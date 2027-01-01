import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  type AnyPgColumn,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import {
  attachments,
  clients,
  currencies,
  customFields,
  tasks,
  users,
  warehouses,
} from './platform';

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7());

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/**
 * Generic named counters (docs/ARCHITECTURE.md): receipt seq per WH per day,
 * box seq per WH per year, batch seq per WH. Incremented under row lock via
 * INSERT ... ON CONFLICT DO UPDATE ... RETURNING.
 */
export const counters = pgTable(
  'counters',
  {
    kind: text('kind').notNull(),
    scopeKey: text('scope_key').notNull(),
    value: bigint('value', { mode: 'number' }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.kind, t.scopeKey] })],
);

// ---------------------------------------------------------------------------
// Receipts (prixod) & lots
// ---------------------------------------------------------------------------

export const receipts = pgTable(
  'receipts',
  {
    id: id(),
    number: text('number').unique(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    clientId: uuid('client_id').references(() => clients.id),
    status: text('status').notNull().default('draft'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    sourceNote: text('source_note'),
    /** Marking written on unknown-code boxes (owner's rule: keep it, resolve later). */
    unclaimedMarking: text('unclaimed_marking'),
    /**
     * Who clears THIS prixod through customs, when the truck's own answer is
     * not the whole story (round 39 follow-up): inside one batch some clients
     * clear their own cargo through their own firm and we clear the rest.
     * NULL means "as the batch says"; `customsByClient` true means the client
     * did it and no cost of ours is involved.
     */
    customsPartnerId: uuid('customs_partner_id').references(() => partners.id),
    customsByClient: boolean('customs_by_client'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    confirmedBy: uuid('confirmed_by').references(() => users.id),
    /** Client-generated idempotency key for offline-safe confirm (spec §3). */
    clientEventUuid: uuid('client_event_uuid').unique(),
    /**
     * The job this cargo was quoted under, when it was quoted at all.
     * Null for ever on the years of receipts that predate deals, and on the
     * cargo clients keep sending without asking a price first — which is
     * exactly the case the deal engine shouts about.
     */
    dealId: uuid('deal_id').references((): AnyPgColumn => deals.id),
    /**
     * The CALCULATION this cargo was priced by (phase E1) — the join that
     * makes «hisob vs haqiqat» possible at all.
     *
     * At the receipt grain because that is the grain the business has: a deal
     * carries many prixods AND many calculations, so neither parent could
     * hold it. `auto` is a suggestion the control screen asks somebody to
     * confirm; only a CONFIRMED link is ever measured, because a guess that
     * silently scores a person is worse than no number.
     */
    calcRequestId: uuid('calc_request_id').references((): AnyPgColumn => calcRequests.id, {
      onDelete: 'set null',
    }),
    calcLinkSource: text('calc_link_source'),
    calcLinkConfirmedAt: timestamp('calc_link_confirmed_at', { withTimezone: true }),
    calcLinkConfirmedBy: uuid('calc_link_confirmed_by').references(() => users.id),
    /**
     * When the sealer was ASKED in Telegram about this `auto` link (0119).
     * The sweep claims by stamping it before the message leaves; every stamp
     * door writes NULL, so a new guess is asked about once.
     */
    calcLinkNotifiedAt: timestamp('calc_link_notified_at', { withTimezone: true }),
    /**
     * The factory stop this prixod came from (0100, «zavod reysi»): the STOP,
     * so «which factory, which phone» is one answer on the receipt card, and
     * the truck's cost splits over the cargo its stops brought. Written by
     * the pickup's own receive door and by attach/detach — never guessed.
     */
    pickupStopId: uuid('pickup_stop_id').references((): AnyPgColumn => pickupStops.id),
    /**
     * Who PHYSICALLY received a prixod the office entered on their behalf
     * (0112, Q9 b): a colleague, or a typed name for somebody with no login.
     * Both NULL = the person who pressed — what every older row means.
     */
    receivedByUserId: uuid('received_by_user_id').references(() => users.id),
    receivedByName: text('received_by_name'),
    /**
     * The client's seller ON THE DAY this cargo was received (0117, the
     * owner's 2a) — written in the same statement as `clientId` by its two
     * writers (`stampFor`, wms/staff/stamp.ts), never later from the client
     * book. NULL = nobody was the seller then; the first seller named
     * afterwards takes it (`stampUnattributedCargo`).
     */
    salesManagerId: uuid('sales_manager_id').references(() => users.id),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('receipts_status_check', sql`${t.status} IN ('draft', 'confirmed', 'voided')`),
    index('receipts_seller_received_idx')
      .on(t.salesManagerId, t.receivedAt)
      .where(sql`${t.status} = 'confirmed' AND ${t.salesManagerId} IS NOT NULL`),
    index('receipts_unstamped_received_idx')
      .on(t.receivedAt)
      .where(sql`${t.status} = 'confirmed' AND ${t.salesManagerId} IS NULL AND ${t.clientId} IS NOT NULL`),
    check(
      'receipts_void_consistency',
      sql`(${t.voidedAt} IS NULL) = (${t.voidReason} IS NULL)`,
    ),
    index('receipts_wh_received_idx').on(t.warehouseId, t.receivedAt),
    index('receipts_client_idx').on(t.clientId),
    index('receipts_unclaimed_idx')
      .on(t.warehouseId, t.receivedAt)
      .where(sql`${t.clientId} IS NULL AND ${t.status} = 'confirmed'`),
    check(
      'receipts_calc_link_source_check',
      sql`${t.calcLinkSource} IS NULL OR ${t.calcLinkSource} IN ('auto', 'person')`,
    ),
    // No constraint ties the confirmation to the link, and that is measured
    // rather than argued: `ON DELETE SET NULL` is an internal UPDATE of the
    // FK column alone, so ANY check spanning `calc_request_id` and a sibling
    // fails 23514 on it and aborts the delete. Every reader asks for both
    // columns, so an orphaned stamp scores nothing.
    index('receipts_calc_request_idx')
      .on(t.calcRequestId)
      .where(sql`${t.calcRequestId} IS NOT NULL`),
    // The ✅/❌ sweep's rows (0119): guesses nobody has been asked about yet.
    index('receipts_calc_link_ask_idx')
      .on(t.calcRequestId)
      .where(
        sql`${t.calcRequestId} IS NOT NULL AND ${t.calcLinkConfirmedAt} IS NULL AND ${t.calcLinkNotifiedAt} IS NULL AND ${t.voidedAt} IS NULL`,
      ),
    check(
      'receipts_received_by_one',
      sql`${t.receivedByUserId} IS NULL OR ${t.receivedByName} IS NULL`,
    ),
    check(
      'receipts_received_by_name_len',
      sql`${t.receivedByName} IS NULL OR char_length(btrim(${t.receivedByName})) BETWEEN 2 AND 120`,
    ),
  ],
);

export const receiptLots = pgTable(
  'receipt_lots',
  {
    id: id(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => receipts.id),
    seq: integer('seq').notNull(),
    /** Assigned at confirm (spec 5.3); immutable afterwards. */
    letter: text('letter'),
    cycleNo: integer('cycle_no'),
    productNameZh: text('product_name_zh').notNull(),
    productNameRu: text('product_name_ru'),
    boxCount: integer('box_count').notNull(),
    dimsMode: text('dims_mode').notNull().default('uniform'),
    boxLengthCm: integer('box_length_cm'),
    boxWidthCm: integer('box_width_cm'),
    boxHeightCm: integer('box_height_cm'),
    boxWeightKg: numeric('box_weight_kg', { precision: 12, scale: 3 }),
    totalWeightKg: numeric('total_weight_kg', { precision: 12, scale: 3 }).notNull(),
    totalVolumeM3: numeric('total_volume_m3', { precision: 12, scale: 4 }).notNull(),
    /** Free-text remark per line (owner's Kashgar file: notes like "loader miscounted"). */
    note: text('note'),
    /**
     * «QR yopishtirilmadi» (0112, Q8): WHEN the lot was declared stickerless.
     * A carton is QR-siz while uncrated and unlabelled since this stamp —
     * the sentence lives in `labels/qrless-sql.ts` and nowhere else.
     */
    qrSkippedAt: timestamp('qr_skipped_at', { withTimezone: true }),
    /**
     * The factory's own barcode as a canonical key (0112, Q10 c). RETIRED
     * (DECISIONS #1224): nothing writes or reads it any more — factories send
     * a text code, which goes in the receipt's unclaimed marking. The column,
     * its CHECK and its index stay for the values typed on 2026-09-28/29.
     */
    factoryBarcode: text('factory_barcode'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('receipt_lots_dims_mode_check', sql`${t.dimsMode} IN ('uniform', 'mixed')`),
    check('receipt_lots_box_count_check', sql`${t.boxCount} > 0`),
    uniqueIndex('receipt_lots_receipt_seq_unique').on(t.receiptId, t.seq),
    index('receipt_lots_letter_idx').on(t.letter),
    check(
      'receipt_lots_factory_barcode_check',
      sql`${t.factoryBarcode} IS NULL OR ${t.factoryBarcode} ~ '^[A-Z0-9./+-]{4,48}$'`,
    ),
    index('receipt_lots_qr_skipped_idx').on(t.id).where(sql`${t.qrSkippedAt} IS NOT NULL`),
    index('receipt_lots_factory_barcode_idx')
      .on(t.factoryBarcode)
      .where(sql`${t.factoryBarcode} IS NOT NULL`),
    // `receipt_lots_product_key_idx` (0119, «Oldingi narx») is created in SQL:
    // an expression index that must equal `productKeySql` character for
    // character, like the trigram indexes 0003 made on the two names.
  ],
);

// ---------------------------------------------------------------------------
// Lot tarkibi (0122) — the paper composition of a lot. The lot, its cartons
// and stickers never change (nobody knows which carton is which); only the
// customs papers and the agent file read these rows — `wms/receipts/
// lot-composition.ts` is their one writer and reader.
// ---------------------------------------------------------------------------

export const lotCompositions = pgTable(
  'lot_compositions',
  {
    lotId: uuid('lot_id')
      .primaryKey()
      .references(() => receiptLots.id, { onDelete: 'cascade' }),
    /**
     * The client's document on THIS prixod — OPTIONAL since 0143 (the owner,
     * 2026-11-10; docs/TARKIB-TUZATISH.md §2). NO ACTION: a file a composition
     * does cite is `in_use`.
     */
    attachmentId: uuid('attachment_id').references(() => attachments.id),
    /** The lot's box_count the composition was stated against (stale check). */
    seenBoxCount: integer('seen_box_count').notNull(),
    /** A TOKEN drawn from `lot_composition_rev_seq` on every write, never a counter (ABA). */
    rev: bigint('rev', { mode: 'number' })
      .notNull()
      .default(sql`nextval('lot_composition_rev_seq')`),
    savedBy: uuid('saved_by')
      .notNull()
      .references(() => users.id),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('lot_compositions_seen_box_count_check', sql`${t.seenBoxCount} > 0`),
    index('lot_compositions_attachment_idx').on(t.attachmentId),
  ],
);

/*
 * Three more columns stand in the table and are NOT declared here on purpose
 * (0155): `name_zh`, `name_zh_source`, `name_zh_tries` — the Chinese name a
 * machine fills. `saveComposition` inserts through this object, so a declared
 * column would refuse every save on a server one migration behind (#472).
 * Written by wms/receipts/tarkib-zh.ts, read through `to_jsonb`.
 */
export const lotCompositionLines = pgTable(
  'lot_composition_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => lotCompositions.lotId, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    name: text('name').notNull(),
    pieces: integer('pieces'),
    cartons: integer('cartons'),
    weightKg: numeric('weight_kg', { precision: 12, scale: 3 }).notNull(),
    volumeM3: numeric('volume_m3', { precision: 12, scale: 4 }).notNull(),
    tnvedCode: text('tnved_code'),
  },
  (t) => [
    check('lot_composition_lines_seq_check', sql`${t.seq} BETWEEN 1 AND 20`),
    check('lot_composition_lines_name_check', sql`char_length(btrim(${t.name})) BETWEEN 2 AND 200`),
    check('lot_composition_lines_pieces_check', sql`${t.pieces} IS NULL OR ${t.pieces} > 0`),
    check('lot_composition_lines_cartons_check', sql`${t.cartons} IS NULL OR ${t.cartons} > 0`),
    check('lot_composition_lines_kg_check', sql`${t.weightKg} > 0 AND ${t.weightKg} <> 'NaN'::numeric`),
    check('lot_composition_lines_m3_check', sql`${t.volumeM3} > 0 AND ${t.volumeM3} <> 'NaN'::numeric`),
    check(
      'lot_composition_lines_tnved_check',
      sql`${t.tnvedCode} IS NULL OR ${t.tnvedCode} ~ '^[0-9]{4,10}$'`,
    ),
    uniqueIndex('lot_composition_lines_lot_seq_unique').on(t.lotId, t.seq),
  ],
);

/**
 * The papers a truck SENT (7a): one row per lot on the truck at the «hujjat
 * yuborildi» tick, `lines` NULL when the lot had no composition then. The
 * element shape is `StoredLine` of `wms/receipts/composition-math.ts`
 * (restated here: platform never imports wms). `segments` = the positions
 * the truck's cartons of the lot held in the lot's order at the tick
 * (`Segment[]` there) — NULL on a truck that does not cross the border and
 * on the rows 0122 backfilled for trucks ticked before it.
 */
export const batchSentCompositions = pgTable(
  'batch_sent_compositions',
  {
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id, { onDelete: 'cascade' }),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => receiptLots.id, { onDelete: 'cascade' }),
    rev: bigint('rev', { mode: 'number' }),
    seenBoxCount: integer('seen_box_count'),
    lines: jsonb('lines').$type<
      | {
          seq: number;
          name: string;
          pieces: number | null;
          cartons: number | null;
          kg: string;
          m3: string;
          tnvedCode: string | null;
        }[]
      | null
    >(),
    segments: jsonb('segments').$type<[number, number][] | null>(),
    frozenAt: timestamp('frozen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'batch_sent_compositions_pk', columns: [t.batchId, t.lotId] }),
    check(
      'batch_sent_compositions_shape_check',
      sql`(${t.rev} IS NULL) = (${t.lines} IS NULL) AND (${t.rev} IS NULL) = (${t.seenBoxCount} IS NULL) AND (${t.lines} IS NULL OR jsonb_typeof(${t.lines}) = 'array')`,
    ),
    check(
      'batch_sent_compositions_segments_check',
      sql`${t.segments} IS NULL OR jsonb_typeof(${t.segments}) = 'array'`,
    ),
    index('batch_sent_compositions_lot_idx').on(t.lotId),
  ],
);

/**
 * Yuk ma'lumoti tekshiruvi (0123, docs/YUK-TEKSHIRUV.md): a person confirmed
 * with the client that the lot is what the warehouse wrote. The row holds
 * WHAT was vouched for (the owner's 2b: name, count, client — and since 0147
 * the kilos and cubic metres, his «2 b» of 2026-11-12, in two SQL-only columns
 * this table never declares: a server one migration behind); every reader
 * compares it with the lot through `wms/receipts/lot-check-sql.ts`, so no
 * writer of those facts ever has to clear it. `wms/receipts/lot-check.ts` is
 * its one writer.
 */
export const lotChecks = pgTable(
  'lot_checks',
  {
    lotId: uuid('lot_id')
      .primaryKey()
      .references(() => receiptLots.id, { onDelete: 'cascade' }),
    seenNameZh: text('seen_name_zh').notNull(),
    /** NULL, never '' — the lot column's own idiom. */
    seenNameRu: text('seen_name_ru'),
    seenBoxCount: integer('seen_box_count').notNull(),
    /** A remembered value compared with `receipts.client_id` — deliberately no FK. */
    seenClientId: uuid('seen_client_id').notNull(),
    note: text('note'),
    checkedBy: uuid('checked_by')
      .notNull()
      .references(() => users.id),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('lot_checks_seen_box_count_check', sql`${t.seenBoxCount} > 0`),
    check('lot_checks_seen_name_ru_check', sql`${t.seenNameRu} IS NULL OR ${t.seenNameRu} <> ''`),
    check('lot_checks_note_check', sql`${t.note} IS NULL OR char_length(${t.note}) BETWEEN 1 AND 500`),
  ],
);

/**
 * What the CLIENT answered about a lot in Telegram — ✅ or ❌ — and what they
 * were SHOWN when they answered (0144, docs/TARKIB-TAKLIFLAR.md §4).
 *
 * The staff tick's twin, and deliberately not a `lot_checks` row: that table
 * is «a colleague vouched», this one is «the owner of the cargo said so
 * themselves», and both can stand on one lot. Like the tick it is a snapshot
 * every reader COMPARES with the lot (`wms/receipts/lot-check-sql.ts`): a
 * rename, a count correction, a new owner or a tarkib written afterwards make
 * it stop matching, and nothing has to clear it. A `yes` that still matches
 * reads ✅; a `no` that still matches takes the ✅ away until the data is
 * corrected, the client answers again, or a person closes the dispute.
 * `wms/receipts/client-confirm.ts` is its one writer.
 */
export const lotClientConfirms = pgTable(
  'lot_client_confirms',
  {
    lotId: uuid('lot_id')
      .primaryKey()
      .references(() => receiptLots.id, { onDelete: 'cascade' }),
    /** 'yes' | 'no' — the client's LATEST answer. */
    verdict: text('verdict').notNull(),
    shownZh: text('shown_zh').notNull(),
    /** The Russian name as the message showed it; NULL, never ''. */
    shownRu: text('shown_ru'),
    shownCount: integer('shown_count').notNull(),
    /** A remembered value compared with `receipts.client_id` — deliberately no FK. */
    shownClientId: uuid('shown_client_id').notNull(),
    /**
     * A digest of the tarkib's goods as the question PRINTED them (names and
     * pieces, in order — `lot-check-sql.ts`); NULL = none was written. Not the
     * tarkib's `rev`: that moves on every TNVED code typed, which nobody showed
     * the client.
     */
    shownGoodsKey: text('shown_goods_key'),
    /** The Telegram chat that pressed. */
    chatId: bigint('chat_id', { mode: 'bigint' }).notNull(),
    /** Who pressed «Mijozdan so'rash»; NULL = the receipt's own push asked. No FK: a remembered value. */
    askedBy: uuid('asked_by'),
    answeredAt: timestamp('answered_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('lot_client_confirms_verdict_check', sql`${t.verdict} IN ('yes', 'no')`),
    check('lot_client_confirms_count_check', sql`${t.shownCount} > 0`),
    check('lot_client_confirms_ru_check', sql`${t.shownRu} IS NULL OR ${t.shownRu} <> ''`),
  ],
);

// ---------------------------------------------------------------------------
// Boxes — the atomic tracked unit — and their movement history
// ---------------------------------------------------------------------------

export const boxes = pgTable(
  'boxes',
  {
    id: id(),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => receiptLots.id),
    shortCode: text('short_code').notNull().unique(),
    seqInLot: integer('seq_in_lot').notNull(),
    status: text('status').notNull().default('in_stock'),
    currentWarehouseId: uuid('current_warehouse_id').references(() => warehouses.id),
    currentBatchId: uuid('current_batch_id').references(() => batches.id),
    crateId: uuid('crate_id').references(() => crates.id),
    labelPrintedAt: timestamp('label_printed_at', { withTimezone: true }),
    damaged: boolean('damaged').notNull().default(false),
    flags: jsonb('flags').notNull().default([]),
    statusReason: text('status_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'boxes_status_check',
      sql`${t.status} IN ('in_stock', 'planned', 'loading', 'in_transit', 'ready_for_pickup', 'issued', 'lost', 'void')`,
    ),
    uniqueIndex('boxes_lot_seq_unique').on(t.lotId, t.seqInLot),
    index('boxes_wh_status_idx').on(t.currentWarehouseId, t.status),
    index('boxes_lot_idx').on(t.lotId),
    index('boxes_crate_idx').on(t.crateId),
    // The other half of "is this box on batch X" (migration 0032). Partial:
    // most boxes sit in a warehouse belonging to no truck at all.
    index('boxes_current_batch_idx').on(t.currentBatchId).where(sql`current_batch_id IS NOT NULL`),
    // Every scan resolves its code by `upper(short_code)` (0112).
    index('boxes_short_code_upper_idx').on(sql`upper(${t.shortCode})`),
  ],
);

// ---------------------------------------------------------------------------
// Crates (yashik/karkas, spec 6.2) — physical consolidation of boxes; a crate
// scan substitutes for its member-box scans in every later scan mode.
// ---------------------------------------------------------------------------

export const crates = pgTable(
  'crates',
  {
    id: id(),
    /** `CR-{WH}{YY}-{00000}`, per-WH-per-year counter (DECISIONS #19). */
    code: text('code').notNull().unique(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    /** One client per crate (spec 6.2 v1 rule); unclaimed cargo cannot be crated. */
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    status: text('status').notNull().default('active'),
    /** Physical form printed on the label: ЯЩИК (yashik), КАРКАС (karkas) or ПАЛЛЕТ (palet, 0112). */
    kind: text('kind').notNull().default('yashik'),
    /** Mirrors the real-world "ask the logist" step — no in-app approval flow. */
    logistApproved: boolean('logist_approved').notNull().default(false),
    note: text('note'),
    /** Measured after packing; may be filled in later. */
    lengthCm: integer('length_cm'),
    widthCm: integer('width_cm'),
    heightCm: integer('height_cm'),
    weightKg: numeric('weight_kg', { precision: 12, scale: 3 }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    dissolvedAt: timestamp('dissolved_at', { withTimezone: true }),
    dissolvedBy: uuid('dissolved_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('crates_status_check', sql`${t.status} IN ('active', 'dissolved')`),
    // A pallet is a crate: one CR- label, one place (0112, Q10 d).
    check('crates_kind_check', sql`${t.kind} IN ('yashik', 'karkas', 'palet')`),
    check(
      'crates_dissolved_consistency',
      sql`(${t.dissolvedAt} IS NULL) = (${t.dissolvedBy} IS NULL)`,
    ),
    index('crates_wh_status_idx').on(t.warehouseId, t.status),
    index('crates_client_idx').on(t.clientId),
  ],
);

// ---------------------------------------------------------------------------
// Handovers — physical release of cargo to a person (M2: unclaimed cargo
// returned to the sender; issuing to clients reuses this in W7/M5).
// ---------------------------------------------------------------------------

export const handovers = pgTable(
  'handovers',
  {
    id: id(),
    /** Set for whole-receipt returns; client issues span receipts and use clientId. */
    receiptId: uuid('receipt_id').references(() => receipts.id),
    clientId: uuid('client_id').references(() => clients.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    kind: text('kind').notNull().default('returned_to_sender'),
    personName: text('person_name').notNull(),
    personPhone: text('person_phone').notNull(),
    /** Phase 3 debt-control hook — checkbox only, no logic (spec). */
    debtOk: boolean('debt_ok').notNull().default(false),
    /**
     * 0104: a `finance.debt_override` holder at the counter allowed cargo
     * with no price to go out (the owner's Q3b) — the price half of the
     * direct tick, recorded beside the debt half.
     */
    priceOk: boolean('price_ok').notNull().default(false),
    /**
     * 0114 (qarz nazorati): what the debt gate SAW at this handover — the
     * balance, the part a deal deferral excused, what was left blocking, and
     * which deferrals covered it and who granted them. NULL = older than 0114.
     */
    owedUsd: numeric('owed_usd', { precision: 14, scale: 2 }),
    blockingUsd: numeric('blocking_usd', { precision: 14, scale: 2 }),
    deferredUsd: numeric('deferred_usd', { precision: 14, scale: 2 }),
    deferrals: jsonb('deferrals').$type<{ dealId: string; code: string; by: string | null; usd: number }[]>(),
    note: text('note'),
    /**
     * 0126 (the owner's D4a): WHY the debt tick let this cargo go — typed by
     * whoever ticked, mandatory when the tick was USED over a real debt, NULL
     * otherwise. NEVER on the act (`note` above prints there and a driver
     * often signs it): read only by the register, the lenta's money door and
     * the owner's Telegram, through `debtReleaseReasonSql`.
     */
    debtNote: text('debt_note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('handovers_kind_check', sql`${t.kind} IN ('returned_to_sender', 'issued_to_client')`),
    check(
      'handovers_debt_note_check',
      sql`${t.debtNote} IS NULL OR (${t.debtOk} AND btrim(${t.debtNote}) <> '' AND char_length(${t.debtNote}) <= 500)`,
    ),
    check(
      'handovers_target_check',
      sql`(${t.kind} = 'returned_to_sender' AND ${t.receiptId} IS NOT NULL) OR (${t.kind} = 'issued_to_client' AND ${t.clientId} IS NOT NULL)`,
    ),
    index('handovers_receipt_idx').on(t.receiptId),
    index('handovers_client_idx').on(t.clientId),
  ],
);

/**
 * Phase 6: permission to issue to a debtor, as a record instead of a phone
 * call. The snapshot is the approved CEILING — a debt that grew past it is a
 * different debt, and the gate refuses. Validity (status, expiry, amount) is
 * re-checked at read time, like the deal deferral.
 */
export const issueApprovals = pgTable(
  'issue_approvals',
  {
    id: id(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    blockingDebtUsd: numeric('blocking_debt_usd', { precision: 14, scale: 2 }).notNull(),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    requestNote: text('request_note'),
    status: text('status').notNull().default('pending'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    consumedHandoverId: uuid('consumed_handover_id').references(() => handovers.id),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    /**
     * 0104: the cartons with no price the decider was shown — a SNAPSHOT,
     * like the debt's ceiling. A carton that lands later is a new question.
     * `[]` = this request asked nothing about price (every older row).
     */
    unpricedBoxIds: jsonb('unpriced_box_ids').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  },
  (t) => [
    check(
      'issue_approvals_status_check',
      sql`${t.status} IN ('pending', 'approved', 'refused', 'consumed')`,
    ),
    check('issue_approvals_decided_check', sql`(${t.status} = 'pending') = (${t.decidedBy} IS NULL)`),
    check(
      'issue_approvals_consumed_check',
      sql`(${t.status} = 'consumed') = (${t.consumedHandoverId} IS NOT NULL)`,
    ),
    check('issue_approvals_unpriced_check', sql`jsonb_typeof(${t.unpricedBoxIds}) = 'array'`),
    index('issue_approvals_gate_idx').on(t.clientId, t.warehouseId, t.status),
  ],
);

export const boxMovements = pgTable(
  'box_movements',
  {
    id: bigint('id', { mode: 'bigint' }).generatedAlwaysAsIdentity().primaryKey(),
    boxId: uuid('box_id')
      .notNull()
      .references(() => boxes.id),
    fromWarehouseId: uuid('from_warehouse_id').references(() => warehouses.id),
    toWarehouseId: uuid('to_warehouse_id').references(() => warehouses.id),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    cause: text('cause').notNull(),
    refType: text('ref_type'),
    refId: uuid('ref_id'),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('box_movements_box_idx').on(t.boxId, t.createdAt),
    // "Is this box on batch X" — the question the loading snapshot, the batch
    // board, the truck map and the cost allocator all ask. Without it, a
    // sequential scan of this table per candidate box (migration 0032).
    index('box_movements_ref_idx').on(t.refType, t.refId, t.cause),
  ],
);

// ---------------------------------------------------------------------------
// Product dictionary (zh → ru), spec §8
// ---------------------------------------------------------------------------

export const productDictionary = pgTable(
  'product_dictionary',
  {
    id: id(),
    zh: text('zh').notNull().unique(),
    ru: text('ru'),
    uz: text('uz'),
    usageCount: integer('usage_count').notNull().default(0),
    verified: boolean('verified').notNull().default(false),
    source: text('source').notNull().default('manual'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('product_dictionary_source_check', sql`${t.source} IN ('manual', 'api', 'import')`),
  ],
);

// ---------------------------------------------------------------------------
// Cost capture (allocation engine arrives in M6)
// ---------------------------------------------------------------------------

export const costTypes = pgTable('cost_types', {
  id: id(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

export const costEntries = pgTable(
  'cost_entries',
  {
    id: id(),
    scope: text('scope').notNull(),
    receiptId: uuid('receipt_id').references(() => receipts.id),
    batchId: uuid('batch_id').references(() => batches.id),
    /** Crating cost target (owner's answer: cost sticks to the crate; M6 allocates to the client). */
    crateId: uuid('crate_id').references(() => crates.id),
    costTypeId: uuid('cost_type_id')
      .notNull()
      .references(() => costTypes.id),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: varchar('currency', { length: 3 })
      .notNull()
      .references(() => currencies.code),
    /** Derived by the recompute job: amount × dated FX rate (spec 6.9). */
    amountUsd: numeric('amount_usd', { precision: 14, scale: 2 }),
    fxRateUsed: numeric('fx_rate_used', { precision: 24, scale: 12 }),
    costDate: date('cost_date').notNull(),
    allocationBasis: text('allocation_basis').notNull().default('weight'),
    clientId: uuid('client_id').references(() => clients.id),
    /**
     * Somebody else settled this cost — the customs firm's own account, the
     * transport company's. The cost still belongs to the cargo, so tannarx is
     * unchanged; what changes is that our cash box never opened and the debt
     * lands on that partner's ledger instead (round 39).
     */
    partnerId: uuid('partner_id').references(() => partners.id),
    /** A factory-pickup truck's cost (0100, B5a) — split over what it brought. */
    pickupId: uuid('pickup_id').references((): AnyPgColumn => pickups.id),
    /**
     * The kassa the money LEFT from (0101, owner 3b): a cost «we paid» used
     * to say nothing about where from, so the same money was typed again as
     * an expense with a kassa. Exclusive with `partnerId` (CHECK).
     */
    accountId: uuid('account_id').references((): AnyPgColumn => moneyAccounts.id),
    /** What left the kassa, in the KASSA's currency (set iff accountId). */
    accountAmount: numeric('account_amount', { precision: 14, scale: 2 }),
    /**
     * What left the kassa, in DOLLARS, and the rate it was taken at (0103,
     * owner's Q13/Q18): the PAYMENT's own figure, frozen when the kassa is
     * named and never re-priced. `amountUsd` stays the tannarx at the day's
     * table rate; the difference is «Kurs farqi (kassa)». NULL while the
     * kassa's currency has no rate (the nightly sweep fills it once).
     */
    accountAmountUsd: numeric('account_amount_usd', { precision: 14, scale: 2 }),
    accountRateUsed: numeric('account_rate_used', { precision: 24, scale: 12 }),
    /** The duplicate expense this cost replaced in a merge (A3/M4a). */
    mergedExpenseId: uuid('merged_expense_id').references((): AnyPgColumn => expenses.id),
    note: text('note'),
    enteredBy: uuid('entered_by')
      .notNull()
      .references(() => users.id),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('cost_entries_scope_check', sql`${t.scope} IN ('receipt', 'batch', 'crate', 'pickup')`),
    check(
      'cost_entries_scope_target_check',
      sql`(${t.scope} = 'receipt' AND ${t.receiptId} IS NOT NULL) OR (${t.scope} = 'batch' AND ${t.batchId} IS NOT NULL) OR (${t.scope} = 'crate' AND ${t.crateId} IS NOT NULL) OR (${t.scope} = 'pickup' AND ${t.pickupId} IS NOT NULL)`,
    ),
    check('cost_entries_amount_check', sql`${t.amount} > 0`),
    check(
      'cost_entries_basis_check',
      sql`${t.allocationBasis} IN ('weight', 'volume', 'chargeable', 'boxes', 'direct_to_client', 'freight')`,
    ),
    index('cost_entries_receipt_idx').on(t.receiptId),
    index('cost_entries_batch_idx').on(t.batchId),
    index('cost_entries_pickup_idx')
      .on(t.pickupId)
      .where(sql`${t.pickupId} IS NOT NULL`),
    check('cost_entries_payer_check', sql`NOT (${t.partnerId} IS NOT NULL AND ${t.accountId} IS NOT NULL)`),
    check(
      'cost_entries_account_amount_check',
      sql`(${t.accountId} IS NULL) = (${t.accountAmount} IS NULL) AND (${t.accountAmount} IS NULL OR (${t.accountAmount} > 0 AND ${t.accountAmount} <> 'NaN'::numeric))`,
    ),
    index('cost_entries_account_idx')
      .on(t.accountId)
      .where(sql`${t.accountId} IS NOT NULL`),
    check(
      'cost_entries_account_usd_check',
      sql`(${t.accountAmountUsd} IS NULL) = (${t.accountRateUsed} IS NULL) AND (${t.accountAmountUsd} IS NULL OR ${t.accountId} IS NOT NULL) AND (${t.accountAmountUsd} IS NULL OR (${t.accountAmountUsd} >= 0 AND ${t.accountAmountUsd} <> 'NaN'::numeric)) AND (${t.accountRateUsed} IS NULL OR (${t.accountRateUsed} > 0 AND ${t.accountRateUsed} <> 'NaN'::numeric))`,
    ),
    index('cost_entries_unplaced_idx')
      .on(t.createdAt)
      .where(sql`${t.voidedAt} IS NULL AND ${t.partnerId} IS NULL AND ${t.accountId} IS NULL`),
  ],
);

/**
 * UNREAD since his 1a of 2026-10-15 («skladlarning o'zini narxi bo'lsin degan
 * narsa kerak emas»): ONE column for every truck (`wms/costing/freight-zone`).
 * 0132 made this side table for his earlier 2c — a column per warehouse — and
 * production may hold rows typed in between, so the table and this
 * declaration stay one release and go together in a later one (never drop
 * data in the release that stops reading it). Nothing in `src/` but this
 * file names it (fenced).
 */
export const warehouseTariffColumns = pgTable(
  'warehouse_tariff_columns',
  {
    warehouseId: uuid('warehouse_id')
      .primaryKey()
      .references(() => warehouses.id, { onDelete: 'cascade' }),
    /** `tariff_zone`, never bare `zone`: in warehouse code that is the TIME zone. */
    tariffZone: text('tariff_zone').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'warehouse_tariff_columns_zone_check',
      sql`${t.tariffZone} <> '' AND ${t.tariffZone} = lower(btrim(${t.tariffZone}))`,
    ),
  ],
);

/**
 * A freight bill's FROZEN copy of the tariff column it is split by, as of its
 * cost_date (0132, his 3a). Recompute, the void guard and every explanation
 * read ONLY this — never `calc_freight_tariffs` — so a later tariff edit
 * never moves a saved bill.
 * One row per live freight bill and none for any other basis; its only
 * reader and writer is `wms/costing/freight-copy.ts`.
 */
export const costEntryTariffs = pgTable(
  'cost_entry_tariffs',
  {
    costEntryId: uuid('cost_entry_id')
      .primaryKey()
      .references(() => costEntries.id, { onDelete: 'cascade' }),
    /** The truck's origin at save — provenance only since his 1a (it no longer chooses the column). */
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    tariffZone: text('tariff_zone').notNull(),
    /** The newest effective date among the copied rows («2026-01-01 tarifi»). */
    tariffFrom: date('tariff_from').notNull(),
    /** His rule 6's «1 kub uchun 10 kg», frozen per bill. */
    lightBelow: integer('light_below').notNull(),
    /** `[{min, max|null, price, perKg}]` — validated as finite on write AND read. */
    bands: jsonb('bands').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'cost_entry_tariffs_zone_check',
      sql`${t.tariffZone} <> '' AND ${t.tariffZone} = lower(btrim(${t.tariffZone}))`,
    ),
    check('cost_entry_tariffs_light_check', sql`${t.lightBelow} BETWEEN 1 AND 1000`),
    check(
      'cost_entry_tariffs_bands_check',
      sql`jsonb_typeof(${t.bands}) = 'array' AND jsonb_array_length(${t.bands}) >= 1`,
    ),
  ],
);

/** Manual dated FX rates (admin/accountant enters; USD is the costing base). */
export const fxRates = pgTable(
  'fx_rates',
  {
    id: id(),
    currency: varchar('currency', { length: 3 })
      .notNull()
      .references(() => currencies.code),
    /** USD per 1 unit of the currency (CNY ≈ 0.14, UZS ≈ 0.00008). */
    rateToUsd: numeric('rate_to_usd', { precision: 24, scale: 12 }).notNull(),
    effectiveDate: date('effective_date').notNull(),
    enteredBy: uuid('entered_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('fx_rates_rate_check', sql`${t.rateToUsd} > 0`),
    uniqueIndex('fx_rates_currency_date_unique').on(t.currency, t.effectiveDate),
  ],
);

/**
 * Materialized per-box shares of a cost entry (spec 6.9) — rebuilt whole per
 * entry by the recompute job; a box's landed cost = Σ its rows.
 */
export const costAllocations = pgTable(
  'cost_allocations',
  {
    id: bigint('id', { mode: 'bigint' }).generatedAlwaysAsIdentity().primaryKey(),
    costEntryId: uuid('cost_entry_id')
      .notNull()
      .references(() => costEntries.id, { onDelete: 'cascade' }),
    boxId: uuid('box_id')
      .notNull()
      .references(() => boxes.id),
    clientId: uuid('client_id').references(() => clients.id),
    amountUsd: numeric('amount_usd', { precision: 14, scale: 4 }).notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('cost_allocations_entry_box_unique').on(t.costEntryId, t.boxId),
    index('cost_allocations_box_idx').on(t.boxId),
    index('cost_allocations_client_idx').on(t.clientId),
  ],
);

// ---------------------------------------------------------------------------
// M3 — Planning, batches, scanning (spec 6.3–6.4, W3/W4)
// ---------------------------------------------------------------------------

/** Truck size presets for the plan editor gauges (reference data). */
export const truckPresets = pgTable(
  'truck_presets',
  {
    id: id(),
    name: text('name').notNull(),
    maxKg: numeric('max_kg', { precision: 12, scale: 3 }).notNull(),
    maxM3: numeric('max_m3', { precision: 12, scale: 4 }).notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('truck_presets_max_kg_check', sql`${t.maxKg} > 0`),
    check('truck_presets_max_m3_check', sql`${t.maxM3} > 0`),
  ],
);

export const batches = pgTable(
  'batches',
  {
    id: id(),
    /** `{WH}-{001}` per-origin-WH sequence. */
    code: text('code').notNull().unique(),
    originWarehouseId: uuid('origin_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    destWarehouseId: uuid('dest_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    type: text('type').notNull().default('transfer'),
    status: text('status').notNull().default('forming'),
    vehiclePlate: text('vehicle_plate'),
    driverName: text('driver_name'),
    driverPhone: text('driver_phone'),
    departedAt: timestamp('departed_at', { withTimezone: true }),
    arrivedAt: timestamp('arrived_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** VED "sent to agent" checkbox (export batches). */
    sentToAgentAt: date('sent_to_agent_at'),
    /**
     * Which firm cleared this truck (round 39). Usually one firm per batch —
     * ours, whose bill lands on its partner ledger — but a client sometimes
     * clears their own cargo through their own firm, and then the only thing
     * worth recording is that they did: no cost of ours is involved.
     */
    customsPartnerId: uuid('customs_partner_id').references(() => partners.id),
    customsByClient: boolean('customs_by_client').notNull().default(false),
    /**
     * Latest manual position pin: {key: at_border|in_kg|in_kz|in_uz, at: ISO} —
     * re-anchors the map estimate. The keys have ONE home
     * (`CHECKPOINT_KEYS`, tracking/map-data.ts), and a truck is offered and
     * accepted only the keys its own road carries (`checkpointsFor`).
     */
    trackingCheckpoint: jsonb('tracking_checkpoint'),
    /**
     * When the customs declaration cleared (owner: «ha rastamojka tugadi
     * tugmasini qo'sh»).
     *
     * Deliberately NOT a fourth `tracking_checkpoint` key: that jsonb is a
     * POSITION and `CHECKPOINT_SEGMENTS` maps each of its keys onto a leg of
     * the route to re-anchor the map's clock. Clearing customs is not a place.
     *
     * NULL means «nobody has said», which is what every truck that departed
     * before this column existed honestly is — never «not cleared».
     */
    customsClearedAt: timestamp('customs_cleared_at', { withTimezone: true }),
    /** «Partiya foydasi» lists only trucks a person marked (0107). */
    profitTracked: boolean('profit_tracked').notNull().default(false),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('batches_type_check', sql`${t.type} IN ('transfer', 'export', 'distribution')`),
    check(
      'batches_status_check',
      sql`${t.status} IN ('forming', 'loading', 'in_transit', 'arrived', 'unloaded', 'closed', 'cancelled')`,
    ),
    check('batches_route_check', sql`${t.originWarehouseId} <> ${t.destWarehouseId}`),
    index('batches_origin_status_idx').on(t.originWarehouseId, t.status),
    // «Ever worn» inside every counter walk and the bot's lookup (0121).
    index('batches_code_upper_idx').on(sql`upper(${t.code})`),
  ],
);

/**
 * «Chegara navbatlari» (0118): the queue at a border post as the logist typed
 * it, one row per post. Absent, or NULL hours, = the corridor's default
 * (`BORDER_POSTS`, tracking/map-data.ts — the only list of posts, hence no
 * CHECK on `post`). Two clocks: `updated_at` is the last write (the panel's
 * age and the colleague check), `hours_since` is when the HOURS changed — the
 * ETA counts queued trucks from it — and `prev_*` is the regime before it, so
 * «had this truck already crossed» is judged against the wait it was being
 * given (`routeWithWaits`). Written by the service only.
 */
export const borderQueue = pgTable(
  'border_queue',
  {
    id: id(),
    post: text('post').notNull(),
    minHours: integer('min_hours'),
    maxHours: integer('max_hours'),
    note: text('note'),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    hoursSince: timestamp('hours_since', { withTimezone: true }).notNull().defaultNow(),
    prevMinHours: integer('prev_min_hours'),
    prevMaxHours: integer('prev_max_hours'),
    prevSince: timestamp('prev_since', { withTimezone: true }),
  },
  (t) => [
    unique('border_queue_post_unique').on(t.post),
    check('border_queue_pair_check', sql`(${t.minHours} IS NULL) = (${t.maxHours} IS NULL)`),
    check(
      'border_queue_range_check',
      sql`${t.minHours} IS NULL OR (${t.minHours} >= 0 AND ${t.maxHours} >= ${t.minHours} AND ${t.maxHours} <= 720)`,
    ),
    check('border_queue_prev_pair_check', sql`(${t.prevMinHours} IS NULL) = (${t.prevMaxHours} IS NULL)`),
    check(
      'border_queue_prev_range_check',
      sql`${t.prevMinHours} IS NULL OR (${t.prevMinHours} >= 0 AND ${t.prevMaxHours} >= ${t.prevMinHours} AND ${t.prevMaxHours} <= 720 AND ${t.prevSince} IS NOT NULL)`,
    ),
    check('border_queue_note_len', sql`${t.note} IS NULL OR length(${t.note}) <= 300`),
  ],
);

/**
 * «Navbatda kechikdi» told (0140, docs/XORGOS-NAVBAT.md §3): one row per
 * (truck, post) the logists were warned about — his 3a, once per queue — and
 * the entry that wait counted from. The claim, written in the same
 * transaction as the message rows (`tracking/queue-alert.ts`), never deleted
 * by the app; time never re-arms it, a LATER entry (a «Chegarada» press after
 * the call) does. `post` is a `BorderPost` with no CHECK, for `border_queue`'s
 * reason.
 */
export const truckQueueAlerts = pgTable(
  'truck_queue_alerts',
  {
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id, { onDelete: 'cascade' }),
    post: text('post').notNull(),
    enteredAt: timestamp('entered_at', { withTimezone: true }).notNull(),
    alertedAt: timestamp('alerted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'truck_queue_alerts_pk', columns: [t.batchId, t.post] })],
);

/**
 * Load plans (W3). "Quick batch" internal transfers may create a batch with
 * no plan; a plan's batch_id is set at approval.
 */
export const loadPlans = pgTable(
  'load_plans',
  {
    id: id(),
    originWarehouseId: uuid('origin_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    destWarehouseId: uuid('dest_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    batchId: uuid('batch_id').references(() => batches.id).unique(),
    truckPresetId: uuid('truck_preset_id').references(() => truckPresets.id),
    /** Snapshot of the preset (or custom limits) at plan creation. */
    maxKg: numeric('max_kg', { precision: 12, scale: 3 }),
    maxM3: numeric('max_m3', { precision: 12, scale: 4 }),
    targetDate: date('target_date'),
    status: text('status').notNull().default('draft'),
    currentVersionNo: integer('current_version_no').notNull().default(0),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'load_plans_status_check',
      sql`${t.status} IN ('draft', 'pending_agent', 'changes_requested', 'approved', 'loading', 'completed', 'cancelled')`,
    ),
    index('load_plans_origin_idx').on(t.originWarehouseId, t.status),
  ],
);

/** Immutable per-submission snapshots; never updated after a verdict. */
export const loadPlanVersions = pgTable(
  'load_plan_versions',
  {
    id: id(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => loadPlans.id),
    versionNo: integer('version_no').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    submittedBy: uuid('submitted_by')
      .notNull()
      .references(() => users.id),
    totalBoxes: integer('total_boxes').notNull(),
    totalKg: numeric('total_kg', { precision: 12, scale: 3 }).notNull(),
    totalM3: numeric('total_m3', { precision: 12, scale: 4 }).notNull(),
    /** The agent stays outside the system — the logist records the verdict. */
    agentVerdict: text('agent_verdict'),
    agentComment: text('agent_comment'),
    verdictRecordedBy: uuid('verdict_recorded_by').references(() => users.id),
    verdictRecordedAt: timestamp('verdict_recorded_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'load_plan_versions_verdict_check',
      sql`${t.agentVerdict} IS NULL OR ${t.agentVerdict} IN ('approved', 'changes_requested')`,
    ),
    uniqueIndex('load_plan_versions_plan_no_unique').on(t.planId, t.versionNo),
  ],
);

export const loadPlanLines = pgTable(
  'load_plan_lines',
  {
    id: id(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => loadPlanVersions.id),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => receiptLots.id),
    /**
     * Set when this line covers boxes packed in a crate — the crate is
     * planned as ONE place and approval reserves exactly its boxes.
     */
    crateId: uuid('crate_id').references(() => crates.id),
    /** Partial selection: may be < the lot's total; remainder stays in stock. */
    plannedBoxCount: integer('planned_box_count').notNull(),
    plannedKg: numeric('planned_kg', { precision: 12, scale: 3 }).notNull(),
    plannedM3: numeric('planned_m3', { precision: 12, scale: 4 }).notNull(),
  },
  (t) => [
    check('load_plan_lines_count_check', sql`${t.plannedBoxCount} > 0`),
    uniqueIndex('load_plan_lines_version_lot_unique').on(t.versionId, t.lotId, t.crateId),
    index('load_plan_lines_lot_idx').on(t.lotId),
    index('load_plan_lines_crate_idx').on(t.crateId),
  ],
);

/**
 * A plan line's ROAD part (0137, docs/YOLDAGI-YUK.md): cartons promised from a
 * truck still on its way to the plan's origin. A side table, never a column on
 * `load_plan_lines` (#1381). No row = no road part. Written only by
 * `wms/planning/road.ts`; read behind `planRoadReady()`.
 */
export const planLineRoad = pgTable(
  'plan_line_road',
  {
    lineId: uuid('line_id')
      .primaryKey()
      .references(() => loadPlanLines.id, { onDelete: 'cascade' }),
    /** The road part as promised at submit — the ceiling, never rewritten. */
    roadBoxCount: integer('road_box_count').notNull(),
    /** Still to be reserved onto the truck; 0 until the approval. */
    roadOwed: integer('road_owed').notNull().default(0),
    /** What the truck's loading ended without (4a) — kept, never erased. */
    roadMissed: integer('road_missed').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'plan_line_road_count_check',
      sql`${t.roadBoxCount} > 0 AND ${t.roadOwed} >= 0 AND ${t.roadMissed} >= 0 AND ${t.roadOwed} + ${t.roadMissed} <= ${t.roadBoxCount}`,
    ),
    index('plan_line_road_owed_idx').on(t.lineId).where(sql`${t.roadOwed} > 0`),
  ],
);

/** Which carton each road claim reserved, and off which truck it landed (NULL = from the shelf at loading). */
export const planRoadClaims = pgTable(
  'plan_road_claims',
  {
    lineId: uuid('line_id')
      .notNull()
      .references(() => loadPlanLines.id, { onDelete: 'cascade' }),
    boxId: uuid('box_id')
      .notNull()
      .references(() => boxes.id),
    inboundBatchId: uuid('inbound_batch_id').references(() => batches.id),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.lineId, t.boxId] }), index('plan_road_claims_box_idx').on(t.boxId)],
);

/** One good of a factory load, as it stood when the plan was submitted. `null` = the factory never said. */
export interface PlanFactoryGood {
  goods: string;
  boxes: number;
  kg: number | null;
  m3: number | null;
}

/**
 * Factory cargo a plan takes before it is received (docs/ZAVOD-PLANDA.md):
 * one owner's whole load on one pickup trip. Hangs off the VERSION because
 * there is no lot yet; the plan line is written when the cargo is received and
 * `planFactoryLots` ties the two. Written only by `wms/planning/factory.ts`;
 * read behind `planFactoryReady()`.
 */
export const planFactoryLoads = pgTable(
  'plan_factory_loads',
  {
    id: id(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => loadPlanVersions.id, { onDelete: 'cascade' }),
    pickupId: uuid('pickup_id')
      .notNull()
      .references(() => pickups.id, { onDelete: 'cascade' }),
    clientId: uuid('client_id').references(() => clients.id),
    marking: text('marking'),
    goods: jsonb('goods').$type<PlanFactoryGood[]>().notNull().default([]),
    /** What the factory (or the driver's recount) said — the promise. */
    boxCount: integer('box_count').notNull(),
    status: text('status').$type<'offered' | 'owed' | 'came' | 'missed'>().notNull().default('offered'),
    cameBoxes: integer('came_boxes').notNull().default(0),
    /** The truck's loading ended or the truck was cancelled: nothing is claimed after. */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('plan_factory_loads_status_check', sql`${t.status} IN ('offered', 'owed', 'came', 'missed')`),
    check(
      'plan_factory_loads_owner_check',
      sql`(${t.clientId} IS NOT NULL) <> (nullif(btrim(${t.marking}), '') IS NOT NULL)`,
    ),
    check('plan_factory_loads_count_check', sql`${t.boxCount} > 0 AND ${t.cameBoxes} >= 0`),
    index('plan_factory_loads_version_idx').on(t.versionId),
    index('plan_factory_loads_pickup_idx').on(t.pickupId),
  ],
);

/** Which plan lines a received prixod wrote for which factory load. */
export const planFactoryLots = pgTable(
  'plan_factory_lots',
  {
    lineId: uuid('line_id')
      .primaryKey()
      .references(() => loadPlanLines.id, { onDelete: 'cascade' }),
    loadId: uuid('load_id')
      .notNull()
      .references(() => planFactoryLoads.id, { onDelete: 'cascade' }),
    /** No FK on purpose: see 0156 (a void holds the prixod while it waits for the road lock). */
    receiptId: uuid('receipt_id').notNull(),
    boxes: integer('boxes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('plan_factory_lots_boxes_check', sql`${t.boxes} > 0`),
    index('plan_factory_lots_load_idx').on(t.loadId),
    index('plan_factory_lots_receipt_idx').on(t.receiptId),
  ],
);

/**
 * Scan facts (W4/W5/W8) — append-only. `clientEventUuid` is the offline
 * idempotency key; crate-scan fan-out rows get derived UUIDs (uuid5).
 */
export const scanEvents = pgTable(
  'scan_events',
  {
    id: id(),
    clientEventUuid: uuid('client_event_uuid').notNull().unique(),
    boxId: uuid('box_id')
      .notNull()
      .references(() => boxes.id),
    crateId: uuid('crate_id').references(() => crates.id),
    batchId: uuid('batch_id').references(() => batches.id),
    handoverId: uuid('handover_id').references(() => handovers.id),
    type: text('type').notNull(),
    method: text('method').notNull(),
    manualReason: text('manual_reason'),
    addedOnSpot: boolean('added_on_spot').notNull().default(false),
    scannedBy: uuid('scanned_by')
      .notNull()
      .references(() => users.id),
    /** Client-side capture time (offline scans arrive late). */
    scannedAt: timestamp('scanned_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('scan_events_type_check', sql`${t.type} IN ('load', 'unload', 'issue')`),
    check('scan_events_method_check', sql`${t.method} IN ('qr', 'manual', 'crate')`),
    check(
      'scan_events_manual_reason_check',
      sql`${t.method} <> 'manual' OR ${t.manualReason} IS NOT NULL`,
    ),
    check(
      'scan_events_target_check',
      sql`(${t.type} = 'issue') = (${t.handoverId} IS NOT NULL) AND (${t.type} <> 'issue') = (${t.batchId} IS NOT NULL)`,
    ),
    index('scan_events_batch_type_idx').on(t.batchId, t.type),
    index('scan_events_box_idx').on(t.boxId),
    index('scan_events_scanner_idx').on(t.scannedBy, t.scannedAt),
    // «This lot was counted on this truck» (0112, Q4) — the IN list is pinned
    // against COUNT_REASONS by a unit test.
    index('scan_events_count_idx')
      .on(t.batchId, t.boxId)
      .where(sql`${t.manualReason} IN ('count_load', 'count_accept', 'count_over')`),
  ],
);

// ---------------------------------------------------------------------------
// ТНВЭД memory (Phase 1.5): confirmed product→customs-code assignments.
// The AI is consulted only for products this table has never seen.
// ---------------------------------------------------------------------------

export const tnvedAssignments = pgTable(
  'tnved_assignments',
  {
    id: id(),
    /** Normalized zh product name — the lookup key. */
    productKey: text('product_key').notNull().unique(),
    productNameZh: text('product_name_zh').notNull(),
    productNameRu: text('product_name_ru'),
    tnvedCode: text('tnved_code').notNull(),
    source: text('source').notNull().default('manual'),
    aiReasoning: text('ai_reasoning'),
    assignedBy: uuid('assigned_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('tnved_assignments_source_check', sql`${t.source} IN ('manual', 'ai')`)],
);

// ---------------------------------------------------------------------------
// Driver tracking: the warehouse worker pairs the driver's phone with THIS
// trip while loading. Android streams real fixes; other phones stay on the
// logist's manual updates + the schedule estimate. Trip-scoped by design, so
// tracking stops by itself when the cargo is delivered.
// ---------------------------------------------------------------------------

export const driverDevices = pgTable(
  'driver_devices',
  {
    id: id(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id),
    platform: text('platform').notNull().default('android'),
    label: text('label'),
    /** Short code typed into the app once; cleared when the token is issued. */
    pairCode: text('pair_code').unique(),
    tokenHash: text('token_hash').unique(),
    pairedAt: timestamp('paired_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    /**
     * "This silence has been reported" (round 55) — set when the silent-truck
     * sweep tells the logists, cleared by the next position, so one silence
     * is one message however many times the sweep runs.
     */
    silentNotifiedAt: timestamp('silent_notified_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('driver_devices_platform_check', sql`${t.platform} IN ('android', 'other')`),
    index('driver_devices_batch_idx').on(t.batchId),
  ],
);

export const driverPositions = pgTable(
  'driver_positions',
  {
    id: bigint('id', { mode: 'bigint' }).generatedAlwaysAsIdentity().primaryKey(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id),
    deviceId: uuid('device_id').references(() => driverDevices.id),
    lat: numeric('lat', { precision: 9, scale: 6 }).notNull(),
    lon: numeric('lon', { precision: 9, scale: 6 }).notNull(),
    accuracyM: integer('accuracy_m'),
    speedKmh: numeric('speed_kmh', { precision: 6, scale: 2 }),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    source: text('source').notNull().default('device'),
    createdBy: uuid('created_by').references(() => users.id),
  },
  (t) => [
    check('driver_positions_source_check', sql`${t.source} IN ('device', 'manual')`),
    check('driver_positions_lat_check', sql`${t.lat} BETWEEN -90 AND 90`),
    check('driver_positions_lon_check', sql`${t.lon} BETWEEN -180 AND 180`),
    index('driver_positions_batch_idx').on(t.batchId, t.recordedAt),
  ],
);

// ---------------------------------------------------------------------------
// Client money ledger (Phase 2.1): no tariffs — every shipment's price is
// negotiated, so the ledger only records agreed charges and incoming
// payments. Balance = Σ charges − Σ payments, in USD via dated FX rates.
// ---------------------------------------------------------------------------

export const clientTransactions = pgTable(
  'client_transactions',
  {
    id: id(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    type: text('type').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: varchar('currency', { length: 3 })
      .notNull()
      .references(() => currencies.code),
    /**
     * Frozen at entry for a PAYMENT or a REFUND. A CHARGE follows its day's
     * rate when that rate is typed late or corrected, through the previewed
     * /admin/fx confirm (0103, owner's Q18: debts may move, payments never).
     */
    rateToUsd: numeric('rate_to_usd', { precision: 24, scale: 12 }).notNull(),
    amountUsd: numeric('amount_usd', { precision: 14, scale: 2 }).notNull(),
    /** Payments only: cash / card / transfer (owner accepts all three). */
    method: text('method'),
    txDate: date('tx_date').notNull(),
    /** Charges from batch pricing point at the batch they price. */
    batchId: uuid('batch_id').references(() => batches.id),
    /**
     * The job this charge is for, when it was raised from one. A charge posted
     * from batch pricing carries it when the client's cargo on that truck is
     * one deal's and nothing else (R3a, derived server-side by `cargoAboard`),
     * or — two or more of his deals aboard — the deal the person setting the
     * price CHOSE (Q8 «c», `truckDealDecision`); null for a deal beside
     * deal-less cargo or a chosen «bitimsiz» — which is a correct answer, not
     * a gap: a deferral cannot cover money nobody tied to a job.
     */
    dealId: uuid('deal_id').references(() => deals.id),
    /** Which cash box the payment landed in (Phase 2.4 cash flow). */
    accountId: uuid('account_id'),
    /**
     * The payment reached us through this partner's account instead of a cash
     * box of ours — the client settled their debt into our transport
     * company's account in China, and the firm took it off what we owe them.
     * `accountId` is NULL on these by construction: no till opened.
     */
    partnerId: uuid('partner_id').references(() => partners.id),
    /**
     * A «kurs farqi» row (0103, Q14): the row where the account's own
     * currency returned to zero. The system's rows are in that currency; a
     * cross-currency residue the accountant closes by hand (Q24 b) is in USD.
     */
    fxAnchorId: uuid('fx_anchor_id').references((): AnyPgColumn => clientTransactions.id),
    /**
     * A «Kompensatsiya» row (0105, Q15): the prixod whose cargo was lost. Only
     * a compensation names a prixod (the CHECK), and its deal follows the
     * prixod's (`followCompensationDealTx`), while its client never moves.
     */
    receiptId: uuid('receipt_id').references(() => receipts.id),
    note: text('note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    // 'refund' (0101, owner R6a): money handed BACK to a client from a kassa.
    // It raises the balance like a charge and lowers a till like an expense.
    // 'fx_diff' (0103, Q14): the dollar residue of an account that reached
    // zero in its own currency — native 0, a signed amount_usd.
    // 'compensation' (0105, Q15): what we pay a client back for LOST cargo
    // above our own price — lowers the balance and the revenue, moves no kassa.
    check(
      'client_transactions_type_check',
      sql`${t.type} IN ('charge', 'payment', 'refund', 'fx_diff', 'compensation')`,
    ),
    check(
      'client_transactions_compensation_check',
      sql`(${t.type} = 'compensation') = (${t.receiptId} IS NOT NULL) AND (${t.type} <> 'compensation' OR (${t.accountId} IS NULL AND ${t.partnerId} IS NULL AND ${t.batchId} IS NULL AND ${t.method} IS NULL AND length(btrim(coalesce(${t.note}, ''))) >= 3))`,
    ),
    index('client_transactions_receipt_idx')
      .on(t.receiptId)
      .where(sql`${t.receiptId} IS NOT NULL`),
    check(
      'client_transactions_refund_check',
      sql`${t.type} <> 'refund' OR (${t.accountId} IS NOT NULL AND ${t.partnerId} IS NULL AND ${t.batchId} IS NULL)`,
    ),
    check(
      'client_transactions_amount_check',
      sql`CASE WHEN ${t.type} = 'fx_diff' THEN ${t.amount} = 0 ELSE ${t.amount} > 0 END`,
    ),
    check(
      'client_transactions_fx_check',
      sql`(${t.type} = 'fx_diff') = (${t.fxAnchorId} IS NOT NULL) AND (${t.type} <> 'fx_diff' OR (${t.accountId} IS NULL AND ${t.partnerId} IS NULL AND ${t.batchId} IS NULL AND ${t.dealId} IS NULL AND ${t.method} IS NULL AND ${t.amountUsd} <> 0 AND ${t.amountUsd} <> 'NaN'::numeric))`,
    ),
    uniqueIndex('client_transactions_fx_anchor_uniq')
      .on(t.fxAnchorId, t.currency)
      .where(sql`${t.type} = 'fx_diff' AND ${t.voidedAt} IS NULL`),
    index('client_transactions_fx_anchor_idx')
      .on(t.fxAnchorId)
      .where(sql`${t.fxAnchorId} IS NOT NULL`),
    check(
      'client_transactions_method_check',
      sql`${t.method} IS NULL OR ${t.method} IN ('cash', 'card', 'transfer')`,
    ),
    index('client_transactions_client_idx').on(t.clientId, t.createdAt),
    index('client_transactions_batch_idx').on(t.batchId),
  ],
);

// ---------------------------------------------------------------------------
// Phase 2.4 — Management accounting (owner: P&L, cash flow, profitability)
//
// Deliberately management accounting, not double-entry bookkeeping (owner's
// choice): the numbers here run the business, while the official books stay
// with the accountant. Cargo costs already live in `cost_entries` and reach
// every box through `cost_allocations`; what was missing was the overhead
// side (rent, salaries…) and somewhere for money to actually sit.
// ---------------------------------------------------------------------------

/** Operating-expense categories — maintained by hand, not hardcoded (owner). */
/**
 * The owner's monthly plan (0102, his answer 5a): what the month should bring
 * in and earn, beside what it did on the dashboard. Keyed on the month's first
 * day; a null figure is «no plan», never a $0 plan.
 */
export const businessTargets = pgTable(
  'business_targets',
  {
    month: date('month').primaryKey(),
    revenueUsd: numeric('revenue_usd', { precision: 14, scale: 2 }),
    netProfitUsd: numeric('net_profit_usd', { precision: 14, scale: 2 }),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('business_targets_month_check', sql`${t.month} = date_trunc('month', ${t.month})::date`),
    check(
      'business_targets_revenue_check',
      sql`${t.revenueUsd} IS NULL OR (${t.revenueUsd} >= 0 AND ${t.revenueUsd} <> 'NaN'::numeric)`,
    ),
    check(
      'business_targets_profit_check',
      sql`${t.netProfitUsd} IS NULL OR ${t.netProfitUsd} <> 'NaN'::numeric`,
    ),
  ],
);

export const expenseCategories = pgTable('expense_categories', {
  id: id(),
  name: text('name').notNull().unique(),
  /**
   * False for expenses that never move money (depreciation). They belong in
   * the P&L but must stay out of the cash-flow report.
   */
  cash: boolean('cash').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(100),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/** Where money actually sits. Owner's list: CN cash USD, UZ cash USD/UZS, card, company account. */
export const moneyAccounts = pgTable(
  'money_accounts',
  {
    id: id(),
    name: text('name').notNull().unique(),
    currency: varchar('currency', { length: 3 })
      .notNull()
      .references(() => currencies.code),
    kind: text('kind').notNull().default('cash'),
    /** Balance carried in from before the system started (owner: "ha kiritamiz"). */
    openingBalance: numeric('opening_balance', { precision: 16, scale: 2 })
      .notNull()
      .default('0'),
    openingDate: date('opening_date'),
    sortOrder: integer('sort_order').notNull().default(100),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [check('money_accounts_kind_check', sql`${t.kind} IN ('cash', 'bank', 'card')`)],
);

/**
 * One overhead expense. FX is frozen at entry exactly like a client
 * transaction (DECISIONS #108): a later rate correction must not silently
 * rewrite a month that has already been reported.
 */
export const expenses = pgTable(
  'expenses',
  {
    id: id(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => expenseCategories.id),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: varchar('currency', { length: 3 })
      .notNull()
      .references(() => currencies.code),
    rateToUsd: numeric('rate_to_usd', { precision: 24, scale: 12 }).notNull(),
    amountUsd: numeric('amount_usd', { precision: 14, scale: 2 }).notNull(),
    expenseDate: date('expense_date').notNull(),
    /** Optional: lets the P&L be split per warehouse / direction (owner). */
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    /** Salaries are entered per employee (owner's answer 5b). */
    employeeId: uuid('employee_id').references(() => users.id),
    /** Which cash box / account it was paid from — drives the cash flow. */
    accountId: uuid('account_id').references(() => moneyAccounts.id),
    /**
     * Paid THROUGH a partner rather than out of a cash box — the owner rents
     * the Chinese warehouses jointly with a transport company and pays the
     * Chinese staff through it. The expense is ours; the money is not.
     */
    partnerId: uuid('partner_id').references(() => partners.id),
    note: text('note'),
    /**
     * The template this payment answers (0099, audit A32/A33). A LIVE
     * non-partial row closes its month (`recurringMonth`); a voided one
     * re-opens it (0106, owner's Q6) — never a slot any one-off on the same
     * day could fill. Written only by accounting/recurring.ts.
     */
    recurringId: uuid('recurring_id').references((): AnyPgColumn => recurringExpenses.id),
    /**
     * WHICH month it answers (0106), the first of that month. Since Q6 the
     * date is the day the money actually left, so a September salary paid on
     * 3 October carries October's date and September's month. A row with a
     * template and no month (the old app during the migrate window) is read
     * as its date's month by every reader (`postingMonth`).
     */
    recurringMonth: date('recurring_month'),
    /**
     * A part payment the person SAID was partial: it leaves the month open
     * for the rest. A person's statement, never inferred from the sum — a
     * deliberately reduced last salary must be able to close its month.
     */
    recurringPartial: boolean('recurring_partial').notNull().default(false),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    check('expenses_amount_check', sql`${t.amount} > 0`),
    index('expenses_date_idx').on(t.expenseDate),
    index('expenses_category_idx').on(t.categoryId, t.expenseDate),
    index('expenses_account_idx').on(t.accountId, t.expenseDate),
    index('expenses_recurring_month_idx')
      .on(t.recurringId, t.recurringMonth)
      .where(sql`${t.recurringId} IS NOT NULL`),
    // One-directional (0106): a month needs a template, not the reverse — the
    // old app may write a template with no month while `migrate` runs.
    check(
      'expenses_recurring_month_check',
      sql`(${t.recurringMonth} IS NULL OR ${t.recurringId} IS NOT NULL)
        AND (${t.recurringMonth} IS NULL OR extract(day FROM ${t.recurringMonth}) = 1)
        AND (NOT ${t.recurringPartial} OR ${t.recurringId} IS NOT NULL)`,
    ),
  ],
);

/**
 * Rasxod xabari (round 107, migration 0083) — a warehouse operator's «men
 * pul sarfladim» with the chek photo, waiting for whoever holds
 * `finance.expenses` to enter the REAL expense with the right kontragent.
 * The skladchi never touches the expense book; the request row is the queue
 * and the audit. `expense_id` lands only after the expense saved — a claim
 * that crashes between the two shows as done-with-nothing on the panel
 * rather than being silently re-enterable (the double-money race is the
 * common case, the crash is not).
 */
export const expenseRequests = pgTable(
  'expense_requests',
  {
    id: id(),
    /** Null when filed from /profile by somebody who belongs to no warehouse (0101). */
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    /**
     * «O'z pulimdan to'ladim» (0101, owner M1a): the reporter paid out of
     * pocket, so the accountant's «Kiritish» books a DEBT to them (their
     * staff counterparty) instead of cash out of a kassa.
     */
    paidBySelf: boolean('paid_by_self').notNull().default(false),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: varchar('currency', { length: 3 })
      .notNull()
      .references(() => currencies.code),
    /** What the money bought — mandatory, it becomes the expense's note. */
    note: text('note').notNull(),
    status: text('status').notNull().default('open'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    expenseId: uuid('expense_id').references(() => expenses.id),
    rejectReason: text('reject_reason'),
  },
  (t) => [
    check('expense_requests_amount_check', sql`${t.amount} > 0`),
    check(
      'expense_requests_status_check',
      sql`${t.status} IN ('open', 'done', 'rejected')`,
    ),
    // The 0054 paired-CHECK idiom: a rejection is exactly a written reason.
    check(
      'expense_requests_reject_check',
      sql`(${t.status} = 'rejected') = (${t.rejectReason} IS NOT NULL)`,
    ),
    // One request per expense — the claim's second half.
    uniqueIndex('expense_requests_expense_unique')
      .on(t.expenseId)
      .where(sql`expense_id IS NOT NULL`),
    index('expense_requests_status_idx').on(t.status, t.createdAt),
    index('expense_requests_author_idx').on(t.createdBy, t.createdAt),
  ],
);

/**
 * «Mijoz to'ladim dedi» (0170): a customer's CLAIM that money was sent — never money. A finance.manage holder ties it
 * to a payment already in the ledger, or answers that it was not found. Survives the purge of the chat it came from.
 * ONE home: `wms/finance/payment-claims.ts`.
 */
export const paymentClaims = pgTable(
  'payment_claims',
  {
    id: id(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    tgMessageId: bigint('tg_message_id', { mode: 'bigint' }).notNull(),
    attachmentId: uuid('attachment_id').references(() => attachments.id, { onDelete: 'set null' }),
    imageHash: text('image_hash'),
    /** The customer's own words, cut at 500. */
    saidText: text('said_text').notNull(),
    /** The figure as they typed it, never parsed into money. */
    saidAmount: text('said_amount'),
    /** What the machine read off the picture — drawn «tekshirilmagan», a source of nothing. */
    readText: text('read_text'),
    caseId: uuid('case_id'),
    status: text('status').$type<'open' | 'matched' | 'rejected'>().notNull().default('open'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    transactionId: uuid('transaction_id').references(() => clientTransactions.id),
    rejectReason: text('reject_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    check('payment_claims_status_check', sql`${t.status} IN ('open', 'matched', 'rejected')`),
    check('payment_claims_reject_check', sql`(${t.status} = 'rejected') = (${t.rejectReason} IS NOT NULL)`),
    check('payment_claims_match_check', sql`(${t.status} = 'matched') = (${t.transactionId} IS NOT NULL)`),
    uniqueIndex('payment_claims_tx_idx').on(t.transactionId).where(sql`${t.transactionId} IS NOT NULL`),
    uniqueIndex('payment_claims_image_idx').on(t.clientId, t.imageHash).where(sql`${t.imageHash} IS NOT NULL`),
    uniqueIndex('payment_claims_line_idx').on(t.managerUserId, t.peerId, t.tgMessageId),
    index('payment_claims_status_idx').on(t.status, t.createdAt),
  ],
);

/**
 * Rent, salaries and the like. A PROMISE WITH A DAY, never a posting (owner's
 * Q6, 0106): every month from `dueFrom` appears on the due list, and only a
 * kassa holder's «To'landi» (or «Bog'lash» onto a payment already typed)
 * writes money — on the day it actually left. Nothing is ever deducted by
 * itself.
 */
export const recurringExpenses = pgTable(
  'recurring_expenses',
  {
    id: id(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => expenseCategories.id),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: varchar('currency', { length: 3 })
      .notNull()
      .references(() => currencies.code),
    dayOfMonth: integer('day_of_month').notNull().default(1),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    employeeId: uuid('employee_id').references(() => users.id),
    accountId: uuid('account_id').references(() => moneyAccounts.id),
    /** Paid through a firm (0099, audit A36) — the posting raises its debt. */
    partnerId: uuid('partner_id').references(() => partners.id),
    note: text('note'),
    active: boolean('active').notNull().default(true),
    /**
     * The first month this template can be due (0106) — its month, the day
     * is not compared. The create form's «Birinchi to'lov» picks this month
     * or next; a reactivation restarts it at today, so the stopped months
     * never come back as arrears.
     */
    dueFrom: date('due_from')
      .notNull()
      .default(sql`((now() AT TIME ZONE 'Asia/Tashkent')::date)`),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('recurring_expenses_amount_check', sql`${t.amount} > 0`),
    check('recurring_expenses_day_check', sql`${t.dayOfMonth} BETWEEN 1 AND 28`),
  ],
);

/**
 * «Bu oy yo'q» (0106): a template-month closed with no money, with the
 * reason in words — a person who left mid-month, a lease paused. Its own
 * record, so a VOIDED payment can mean «that payment was a mistake» (the
 * month re-opens) instead of #999's «not this month». Undone by voiding the
 * skip, never by deleting it.
 */
export const recurringSkips = pgTable(
  'recurring_skips',
  {
    id: id(),
    recurringId: uuid('recurring_id')
      .notNull()
      .references(() => recurringExpenses.id),
    month: date('month').notNull(),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by').references(() => users.id),
  },
  (t) => [
    check('recurring_skips_month_check', sql`extract(day FROM ${t.month}) = 1`),
    check('recurring_skips_reason_check', sql`length(btrim(${t.reason})) > 0`),
    uniqueIndex('recurring_skips_live_idx')
      .on(t.recurringId, t.month)
      .where(sql`voided_at IS NULL`),
  ],
);

/**
 * Moving money between our own accounts (China cash → company account).
 * Without this the cash-flow report would read a transfer as an expense.
 */
export const accountTransfers = pgTable(
  'account_transfers',
  {
    id: id(),
    fromAccountId: uuid('from_account_id')
      .notNull()
      .references(() => moneyAccounts.id),
    toAccountId: uuid('to_account_id')
      .notNull()
      .references(() => moneyAccounts.id),
    /** Amounts are per side: a CNY cash box can fund a USD account. */
    amountFrom: numeric('amount_from', { precision: 14, scale: 2 }).notNull(),
    amountTo: numeric('amount_to', { precision: 14, scale: 2 }).notNull(),
    amountUsd: numeric('amount_usd', { precision: 14, scale: 2 }).notNull(),
    /**
     * The TO side in dollars, frozen at entry (0103, U11): its difference from
     * `amountUsd` is the exchange spread. NULL while the to-currency has no
     * rate — never a refusal; the nightly sweep fills it once.
     */
    amountToUsd: numeric('amount_to_usd', { precision: 14, scale: 2 }),
    transferDate: date('transfer_date').notNull(),
    note: text('note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    check('account_transfers_amount_check', sql`${t.amountFrom} > 0 AND ${t.amountTo} > 0`),
    check('account_transfers_distinct_check', sql`${t.fromAccountId} <> ${t.toAccountId}`),
    check(
      'account_transfers_amount_to_usd_check',
      sql`${t.amountToUsd} IS NULL OR (${t.amountToUsd} >= 0 AND ${t.amountToUsd} <> 'NaN'::numeric)`,
    ),
    index('account_transfers_date_idx').on(t.transferDate),
  ],
);

// ---------------------------------------------------------------------------
// CRM (Phase 2.3): leads, funnel, contact history
// ---------------------------------------------------------------------------

/** Where a lead came from — the owner maintains the list himself. */
export const leadSources = pgTable('lead_sources', {
  id: id(),
  name: text('name').notNull().unique(),
  /**
   * A stable handle the CODE uses, while the NAME stays the owner's to edit.
   * Find-or-create by name would split `funnelReport` the first time somebody
   * renamed «Instagram» (migration 0065).
   */
  key: text('key'),
  /**
   * The shared secret for `POST /api/leads/in/<key>` (migration 0068). NULL
   * means that door does not exist and the route 404s — a webhook that
   * authenticates nothing is a public write into the funnel.
   */
  webhookSecret: text('webhook_secret'),
  sortOrder: integer('sort_order').notNull().default(100),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/**
 * The owner's list of why a job dies (round 98, «yopilish sababini listdan
 * belgilaydigan qilishimiz kerak»). The pickers offer these; the record on
 * the lead/deal stays TEXT — the label at the moment of choosing — so a
 * rename never rewrites what somebody recorded, and reasons typed before the
 * list existed keep their words.
 */
export const lostReasons = pgTable(
  'lost_reasons',
  {
    id: id(),
    label: text('label').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('lost_reasons_label_unique').on(sql`lower(${t.label})`)],
);

/**
 * Funnel stages as data, not an enum: every company words its funnel
 * differently. `kind` is the only part the code reasons about — a stage is
 * still open, a won deal, or a lost one.
 */
export const leadStages = pgTable(
  'lead_stages',
  {
    id: id(),
    name: text('name').notNull().unique(),
    kind: text('kind').notNull().default('open'),
    /**
     * A fixed palette rather than free-form hex: the classes are compiled by
     * Tailwind, so an arbitrary colour would simply not render.
     */
    color: text('color').notNull().default('gray'),
    sortOrder: integer('sort_order').notNull().default(100),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    check('lead_stages_kind_check', sql`${t.kind} IN ('open', 'won', 'lost')`),
    check(
      'lead_stages_color_check',
      sql`${t.color} IN ('gray', 'blue', 'green', 'amber', 'red', 'purple', 'teal')`,
    ),
  ],
);

/** Someone who has asked about cargo but has no client code yet. */
export const leads = pgTable(
  'leads',
  {
    id: id(),
    name: text('name').notNull(),
    phone: text('phone'),
    company: text('company'),
    sourceId: uuid('source_id').references(() => leadSources.id),
    stageId: uuid('stage_id')
      .notNull()
      .references(() => leadStages.id),
    /** The sales manager who owns the conversation. */
    ownerId: uuid('owner_id').references(() => users.id),
    note: text('note'),
    /**
     * The SERVICE price quoted after the hisoblatish stage (round 71, the
     * owner's answer overriding #108's "no price on a lead"): «tovarga
     * hisoblatish bosqichidan keyin bizning servicemiz narxi yozilishi kerak
     * va shu narx yutildimi yo'qmi etapiga o'tadi». Nullable — an unquoted
     * lead is the normal state — and carried into the deal's quote when the
     * won lead opens its job.
     */
    quotedAmount: numeric('quoted_amount', { precision: 14, scale: 2 }),
    quotedCurrency: varchar('quoted_currency', { length: 3 }),
    quotedVolumeM3: numeric('quoted_volume_m3', { precision: 12, scale: 3 }),
    quotedWeightKg: numeric('quoted_weight_kg', { precision: 12, scale: 3 }),
    /** "Call back on Friday" — what the follow-up list is built from. */
    nextActionAt: date('next_action_at'),
    nextActionNote: text('next_action_note'),
    /** Set when the lead becomes a client card; the lead row itself stays. */
    clientId: uuid('client_id').references(() => clients.id),
    /** Which human being this is, when several codes belong to one person. */
    personId: uuid('person_id'),
    lostReason: text('lost_reason'),
    /**
     * When the card was DECIDED — stamped on a move into won/lost, cleared
     * by a revival (0076). `updated_at` moves on every edit and cannot
     * answer «what did we close this month».
     */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /**
     * Null when the lead arrived by itself — an advert, the public form, the
     * bot. Naming the round-robin owner as its author would put a sentence in
     * the audit trail that nobody said (migration 0065).
     */
    createdBy: uuid('created_by').references(() => users.id),
    /** Set when a machine created it; what the inbound rotation counts. */
    inboundAt: timestamp('inbound_at', { withTimezone: true }),
    /**
     * Where the card sits in its column, by the owner's own hand (0075).
     *
     * NULL means nobody has placed it, which sorts FIRST — the top of the
     * column, where a brand-new lead has always appeared.
     */
    boardOrder: doublePrecision('board_order'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('leads_stage_idx').on(t.stageId),
    index('leads_board_order_idx').on(t.stageId, t.boardOrder),
    index('leads_owner_idx').on(t.ownerId),
    index('leads_person_idx').on(t.personId),
    index('leads_next_action_idx').on(t.nextActionAt),
    index('leads_closed_idx').on(t.closedAt),
    // 0136: a code may carry MANY leads (his 2026-10-27, «yutildi» into an
    // existing code). The unique index of 0021 is gone, one-way.
    index('leads_client_idx').on(t.clientId).where(sql`${t.clientId} IS NOT NULL`),
  ],
);

/**
 * One log for both sides of the funnel. The call that won a lead and the call
 * about a late payment a year later belong on the same timeline; two tables
 * would have split a single person's history in half.
 *
 * 0127 (the staff threads) added three columns that are deliberately NOT
 * declared here this release: `calc_request_id` (the calculation a note is a
 * question or answer about), and `tg_chat_id` + `tg_message_id` (the
 * Telegram message a reply landed from — provenance and idempotency key).
 * Drizzle names EVERY declared column in every INSERT (an absent value is
 * rendered `default`), in a bare `.returning()` and in every whole-row
 * select — and those statements are every note writer in the app
 * (`addActivity`) and two reads, one of them the VED's calc page outside any
 * catch. Declared, they would turn every note save into a 42703 on a
 * database one migration behind (#472). So they live in raw SQL only: written
 * by `wms/crm/thread.ts` `addThreadMessage`, read bare only in `thread.ts` and
 * `thread-reply.ts`, and through `to_jsonb(row)` everywhere else (NULL, not
 * 42703, on an old schema). A LATER release, once 0127 is everywhere, may
 * declare them — after checking that no whole-row statement remains. Fenced
 * by tests/unit/thread-wire.test.ts.
 */
export const crmActivities = pgTable(
  'crm_activities',
  {
    id: id(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    kind: text('kind').notNull(),
    happenedAt: timestamp('happened_at', { withTimezone: true }).notNull().defaultNow(),
    note: text('note').notNull(),
    /** Null for a note a machine wrote — see leads.createdBy (0065). */
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    // Widened by 0129 with 'receipt','batch' — a prixod's and a truck's staff threads.
    check('crm_activities_entity_check', sql`${t.entityType} IN ('lead', 'client', 'deal', 'receipt', 'batch')`),
    check('crm_activities_kind_check', sql`${t.kind} IN ('call', 'meeting', 'message', 'note')`),
    index('crm_activities_entity_idx').on(t.entityType, t.entityId, t.happenedAt),
  ],
);

/**
 * How far a person has read one staff thread (0127) — a card's notes or a
 * calculation's Q&A. «Unread» is DERIVED from this and the notes (the newest
 * note is somebody else's and later than `read_at`), never stored as a
 * counter: a counter would be a second writer of a fact the notes already
 * hold. Written with GREATEST (tg_chat_reads' shape), so an out-of-order mark
 * never moves it back. A new TABLE is safe to declare: only its own
 * statements name it, and each sits behind a catch.
 */
export const threadReads = pgTable(
  'thread_reads',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    threadKind: text('thread_kind').notNull(),
    threadId: uuid('thread_id').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'thread_reads_pk', columns: [t.userId, t.threadKind, t.threadId] }),
    // Widened by 0129 with 'receipt','batch' (a CHECK widening, like 0125).
    check('thread_reads_kind_check', sql`${t.threadKind} IN ('lead', 'deal', 'client', 'calc', 'receipt', 'batch')`),
  ],
);

/**
 * Every lead that arrived by ITSELF — an advert, the public form, the bot.
 *
 * It exists for two jobs a `leads` row cannot do. The first is idempotency:
 * Meta re-delivers a webhook until it is answered 200, and a form page reloads,
 * so the second copy has to be refused by the DATABASE rather than by a check
 * somebody can forget. The second is the honest record of what was NOT created
 * — the capped, the duplicated, the ones that turned out to be a client. «Why
 * did the advert produce nothing today» is not answerable from a table that
 * only holds what exists.
 */
export const leadIntakes = pgTable(
  'lead_intakes',
  {
    id: id(),
    channel: text('channel').notNull(),
    /** Meta's leadgen id — the idempotency key. Null for a form post. */
    externalId: text('external_id'),
    sourceKey: text('source_key'),
    /** Whatever names the campaign: {utm} or {form_id, ad_id, page_id}. */
    ref: jsonb('ref'),
    phone: text('phone'),
    name: text('name'),
    outcome: text('outcome').notNull(),
    /** 'no_contact' / 'replay' / 'capped' — only when nothing was created. */
    reason: text('reason'),
    /**
     * The form's raw question/answer pairs (0074), capped in code — the
     * «seen questions» the mapping screen lists. Null for doors that carry
     * no questions and for every row before the column existed.
     */
    fields: jsonb('fields'),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    /**
     * The first-contact clock (0113, the owner's 5a). NULL = not measured:
     * every row before it, and every site/client/dropped arrival. Both
     * writers of these columns are RAW SQL on purpose (wms/crm/inbound.ts
     * `record`, site-assign.ts, wms/crm/first-contact.ts): drizzle's insert
     * names every column it knows, so a drizzle insert here would refuse the
     * whole arrival on a database one migration behind — and the arrival
     * ledger is the replay fence.
     */
    contactClockAt: timestamp('contact_clock_at', { withTimezone: true }),
    contactDueAt: timestamp('contact_due_at', { withTimezone: true }),
    contactedAt: timestamp('contacted_at', { withTimezone: true }),
    contactKind: text('contact_kind'),
    contactedBy: uuid('contacted_by').references(() => users.id, { onDelete: 'set null' }),
    contactAlertedAt: timestamp('contact_alerted_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'lead_intakes_contact_kind_check',
      sql`${t.contactKind} IS NULL OR ${t.contactKind} IN ('call', 'telegram', 'note', 'stage', 'followup')`,
    ),
    check(
      'lead_intakes_contact_pair_check',
      sql`(${t.contactedAt} IS NULL) = (${t.contactKind} IS NULL)`,
    ),
    index('lead_intakes_contact_clock_idx')
      .on(t.contactClockAt)
      .where(sql`${t.contactClockAt} IS NOT NULL`),
    check(
      'lead_intakes_channel_check',
      sql`${t.channel} IN ('form', 'meta', 'telegram', 'webhook', 'site', 'email')`,
    ),
    check(
      'lead_intakes_outcome_check',
      sql`${t.outcome} IN ('created', 'joined', 'client', 'dropped')`,
    ),
    uniqueIndex('lead_intakes_external_idx')
      .on(t.channel, t.externalId)
      .where(sql`${t.externalId} IS NOT NULL`),
    index('lead_intakes_phone_idx')
      .on(t.phone, t.createdAt)
      .where(sql`${t.phone} IS NOT NULL`),
    index('lead_intakes_source_idx').on(t.sourceKey, t.createdAt),
  ],
);

/**
 * One routing rule for inbound leads (migration 0073): «this stream goes to
 * these people». Read top-down by sortOrder, first match wins; no match falls
 * back to the general per-person rotation (`users.inbound_rota`). Inside a
 * matched rule the same fewest-first fairness applies over its members.
 */
export const inboundRoutes = pgTable(
  'inbound_routes',
  {
    id: id(),
    sortOrder: integer('sort_order').notNull().default(0),
    /** Null = any source; otherwise one of INBOUND_SOURCE_KEYS. */
    sourceKey: text('source_key'),
    /** Null = no text condition; case-insensitive contains over name + note. */
    keyword: text('keyword'),
    /**
     * The volume window (0074): matched against the mapped kub answer or a
     * volume read from the arrival's own text; a rule with a window set does
     * NOT match an arrival whose volume is unknown.
     */
    minM3: numeric('min_m3', { precision: 12, scale: 3 }),
    maxM3: numeric('max_m3', { precision: 12, scale: 3 }),
    /** Members, as the automation notify action stores its userIds. */
    userIds: jsonb('user_ids').notNull().default([]),
    active: boolean('active').notNull().default(true),
    /** How many leads this rule has assigned — the list's fire_count. */
    assignedCount: integer('assigned_count').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('inbound_routes_order_idx').on(t.sortOrder, t.createdAt)],
);

/**
 * The tarjimon (0074): one decision per advert-form question key. `note` is a
 * stored decision too — a key somebody answered «leave it in the note» about
 * must stop reappearing in the unmapped list (round 82's include/exclude
 * shape). The field FK CASCADEs because a mapping is derived configuration:
 * deleting its field must not strand a row that 23503s the fields admin.
 */
export const leadFieldMap = pgTable(
  'lead_field_map',
  {
    id: id(),
    key: text('key').notNull().unique(),
    target: text('target').notNull(),
    fieldId: uuid('field_id').references(() => customFields.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('lead_field_map_target_check', sql`${t.target} IN ('kub', 'kg', 'field', 'note')`),
    check('lead_field_map_field_check', sql`(${t.target} = 'field') = (${t.fieldId} IS NOT NULL)`),
  ],
);

/**
 * One human being holding several client codes (owner: "ha birlashtiraylik").
 *
 * A layer ABOVE clients, not a merge: each code keeps its own letters, stock,
 * cargo history and cabinet link — merging the rows would rewrite years of
 * receipts — while the person ties them together for the sales side.
 */
export const crmPeople = pgTable('crm_people', {
  id: id(),
  name: text('name').notNull(),
  phones: jsonb('phones').notNull().default([]),
  note: text('note'),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------
// Bitim (deal) — one client's job, from "please price this" to "paid"
//
// The specification is docs/DEALS.md, settled with the owner in his own words.
// The reason it exists is worth repeating here, because it decides the shape:
// the pain is NOT the absence of a record, it is the GAP between the price we
// quoted and the cargo that actually turned up, seen too late. So a deal holds
// the quote and the reality side by side — and the reality side is never typed
// in by a human, it is summed from the receipts pointing at the deal.
// ---------------------------------------------------------------------------

/** The board's columns; the owner reshapes his own pipeline. */
export const dealStages = pgTable(
  'deal_stages',
  {
    id: id(),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('open'),
    color: text('color').notNull().default('gray'),
    sortOrder: integer('sort_order').notNull().default(100),
    active: boolean('active').notNull().default(true),
    /**
     * Round 26 (owner's item 6): the cargo state that pulls a deal INTO this
     * stage by itself — forward only, open deals only. Null = the stage is
     * moved to by hand alone, which is how every stage shipped.
     */
    cargoTrigger: text('cargo_trigger'),
    createdAt: createdAt(),
  },
  (t) => [
    check('deal_stages_kind_check', sql`${t.kind} IN ('open', 'won', 'lost')`),
    check(
      'deal_stages_color_check',
      sql`${t.color} IN ('gray', 'blue', 'green', 'amber', 'red', 'purple', 'teal')`,
    ),
    check(
      'deal_stages_cargo_trigger_check',
      sql`${t.cargoTrigger} IS NULL OR ${t.cargoTrigger} IN ('received', 'departed', 'arrived', 'ready', 'handed_partial', 'handed')`,
    ),
  ],
);

export const deals = pgTable(
  'deals',
  {
    id: id(),
    /** `B-000123` — the number staff say out loud on the phone. */
    code: text('code').notNull().unique(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    stageId: uuid('stage_id')
      .notNull()
      .references(() => dealStages.id),
    /**
     * Who is carrying it right now. Ownership changes hands mid-job here, so
     * this is a current value with an audit trail behind it, not a stamp.
     */
    ownerId: uuid('owner_id').references(() => users.id),
    title: text('title'),

    // The quote: what we told the client.
    quotedVolumeM3: numeric('quoted_volume_m3', { precision: 12, scale: 3 }),
    quotedWeightKg: numeric('quoted_weight_kg', { precision: 12, scale: 3 }),
    quotedAmount: numeric('quoted_amount', { precision: 14, scale: 2 }),
    quotedCurrency: varchar('quoted_currency', { length: 3 }).references(() => currencies.code),
    quotedAt: timestamp('quoted_at', { withTimezone: true }),
    quotedBy: uuid('quoted_by').references(() => users.id),
    /** The clock starts when the VED manager is GIVEN the task (DEALS.md #5). */
    quoteRequestedAt: timestamp('quote_requested_at', { withTimezone: true }),

    /** Damage is a discount ON THE DEAL, so profit per deal stays honest (#3). */
    discountAmount: numeric('discount_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0'),
    discountReason: text('discount_reason'),
    discountBy: uuid('discount_by').references(() => users.id),
    discountAt: timestamp('discount_at', { withTimezone: true }),

    /** "I'll pay when it's all here" — scoped to this job, with an end (#4). */
    deferralReason: text('deferral_reason'),
    deferredBy: uuid('deferred_by').references(() => users.id),
    deferredAt: timestamp('deferred_at', { withTimezone: true }),
    deferUntilAllArrived: boolean('defer_until_all_arrived').notNull().default(false),
    deferUntilDate: date('defer_until_date'),
    deferralEndedAt: timestamp('deferral_ended_at', { withTimezone: true }),

    note: text('note'),
    lostReason: text('lost_reason'),
    /** See `leads.closedAt` — the same column, the same rule (0076). */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    /** See `leads.boardOrder` — the same column, the same rule (0075). */
    boardOrder: doublePrecision('board_order'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('deals_board_order_idx').on(t.stageId, t.boardOrder),
    index('deals_closed_idx').on(t.closedAt),
    check(
      'deals_quote_currency_check',
      sql`(${t.quotedAmount} IS NULL) OR (${t.quotedCurrency} IS NOT NULL)`,
    ),
    check('deals_discount_check', sql`${t.discountAmount} >= 0`),
    check(
      'deals_discount_reason_check',
      sql`(${t.discountAmount} = 0) OR (${t.discountReason} IS NOT NULL)`,
    ),
    check(
      'deals_deferral_check',
      sql`(${t.deferredAt} IS NULL) OR (${t.deferralReason} IS NOT NULL AND (${t.deferUntilAllArrived} OR ${t.deferUntilDate} IS NOT NULL))`,
    ),
    index('deals_client_idx').on(t.clientId, t.createdAt),
    index('deals_stage_idx').on(t.stageId),
    index('deals_owner_idx').on(t.ownerId),
  ],
);

/**
 * LTL / FTL (0135, the owner's 1a 2a 6a): SIDE tables, never a column on
 * leads / deals / receipts — a declared column there is named by every
 * whole-row read of the three hottest tables and would answer them 42703 one
 * migration behind (#1381, #735). No row = LTL, the business's default.
 * The one writer is `wms/ftl/service.ts`; see the migration for the rules.
 */
export const leadFtl = pgTable('lead_ftl', {
  leadId: uuid('lead_id')
    .primaryKey()
    .references(() => leads.id, { onDelete: 'cascade' }),
  markedBy: uuid('marked_by').references(() => users.id, { onDelete: 'set null' }),
  /** An office mark (admin/logist/accountant) reaches every prixod of the client, a seller's only his own. */
  byOffice: boolean('by_office').notNull(),
  markedAt: timestamp('marked_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Which client a lead is ABOUT when it is not the client's own (0136, 6.8 b):
 * a request a seller sends for a COLLEAGUE's client lands as a lead in the
 * sender's funnel, unbound (`leads.client_id` NULL, so it stays on his call
 * list). A side table, never a column on `leads` (#1381). Read behind
 * `leadAboutReady()` (crm/lead-about.ts) — one migration behind it is absent.
 */
export const leadAboutClient = pgTable(
  'lead_about_client',
  {
    leadId: uuid('lead_id')
      .primaryKey()
      .references(() => leads.id, { onDelete: 'cascade' }),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('lead_about_client_client_idx').on(t.clientId)],
);

export const dealFtl = pgTable('deal_ftl', {
  dealId: uuid('deal_id')
    .primaryKey()
    .references(() => deals.id, { onDelete: 'cascade' }),
  markedBy: uuid('marked_by').references(() => users.id, { onDelete: 'set null' }),
  byOffice: boolean('by_office').notNull(),
  markedAt: timestamp('marked_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A prixod's mode when it is not simply «LTL, following its deal»: an FTL it
 * INHERITED from `fromDealId` (hand = false), or a person's decision on the
 * prixod card (hand = true, either mode), which no deal change overrides.
 */
export const receiptLoadMode = pgTable(
  'receipt_load_mode',
  {
    receiptId: uuid('receipt_id')
      .primaryKey()
      .references(() => receipts.id, { onDelete: 'cascade' }),
    mode: text('mode').notNull(),
    hand: boolean('hand').notNull(),
    byOffice: boolean('by_office').notNull().default(false),
    fromDealId: uuid('from_deal_id').references(() => deals.id, { onDelete: 'cascade' }),
    setBy: uuid('set_by').references(() => users.id, { onDelete: 'set null' }),
    setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('receipt_load_mode_mode_check', sql`${t.mode} IN ('ltl', 'ftl')`),
    check(
      'receipt_load_mode_shape_check',
      sql`(${t.hand} AND ${t.fromDealId} IS NULL) OR (NOT ${t.hand} AND ${t.mode} = 'ftl' AND ${t.fromDealId} IS NOT NULL)`,
    ),
    index('receipt_load_mode_deal_idx')
      .on(t.fromDealId)
      .where(sql`${t.fromDealId} IS NOT NULL`),
  ],
);

/**
 * One priced item. A price may be set per line OR as one total on the deal —
 * the owner's people do both — so amounts here are nullable and the deal's own
 * `quotedAmount` wins when it is set.
 */
export const dealLines = pgTable(
  'deal_lines',
  {
    id: id(),
    dealId: uuid('deal_id')
      .notNull()
      .references(() => deals.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    description: text('description').notNull(),
    tnvedCode: text('tnved_code'),
    quantity: numeric('quantity', { precision: 14, scale: 3 }),
    unit: text('unit'),
    quotedVolumeM3: numeric('quoted_volume_m3', { precision: 12, scale: 3 }),
    quotedWeightKg: numeric('quoted_weight_kg', { precision: 12, scale: 3 }),
    quotedAmount: numeric('quoted_amount', { precision: 14, scale: 2 }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [index('deal_lines_deal_idx').on(t.dealId, t.seq)],
);

/**
 * Cargo a client has told us is on its way to one of our warehouses.
 *
 * The sales side hears "I'm sending five boxes to Yiwu on Friday" days before
 * those boxes exist anywhere in this system; until now that sentence lived in
 * a chat and the warehouse found out when a courier walked in. A waiting row
 * is a promise, not stock: it holds no boxes, no letters and no money, and it
 * closes when the real receipt is confirmed.
 */
export const expectedArrivals = pgTable(
  'expected_arrivals',
  {
    id: id(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    /** A known client, or a marking for someone who has no code yet. */
    clientId: uuid('client_id').references(() => clients.id),
    marking: text('marking'),
    /** The client's own count — the receipt is what corrects it. */
    boxCount: integer('box_count'),
    /** …and the two numbers the price is made of, when the client knows them. */
    weightKg: numeric('weight_kg', { precision: 12, scale: 3 }),
    volumeM3: numeric('volume_m3', { precision: 12, scale: 4 }),
    expectedOn: date('expected_on'),
    note: text('note'),
    status: text('status').notNull().default('waiting'),
    receiptId: uuid('receipt_id').references(() => receipts.id),
    arrivedAt: timestamp('arrived_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'expected_arrivals_status_check',
      sql`${t.status} IN ('waiting', 'arrived', 'cancelled')`,
    ),
    check(
      'expected_arrivals_who_check',
      sql`${t.clientId} IS NOT NULL OR ${t.marking} IS NOT NULL`,
    ),
    index('expected_arrivals_client_idx').on(t.clientId),
  ],
);

/**
 * The manager's Telegram conversation with a client, inside the CRM.
 *
 * The owner's reality: "biz clientlarimiz bn 95 foiz telegramda gaplashamiz."
 * Until now that conversation lived on one person's phone — when a manager
 * left, every promise, price and agreement went with them.
 *
 * Only conversations that MATCH THE CLIENT BOOK are ever written here. A
 * manager's family, friends and other business are read past and dropped, and
 * the schema helps keep that promise: `client_id` is NOT NULL, so there is
 * nowhere to put a message that belongs to nobody.
 */
export const tgMessages = pgTable(
  'tg_messages',
  {
    id: id(),
    /**
     * Nullable since 0064 — a conversation may belong to an open LEAD, which
     * is how a customer who is not in the book yet stops being invisible.
     * The CHECK keeps the fence structural: client OR lead, never neither.
     */
    clientId: uuid('client_id').references(() => clients.id),
    /** The open lead this chat opened (0064), until it becomes a client. */
    leadId: uuid('lead_id').references(() => leads.id),
    /** Whose account it was read from — two managers are two conversations. */
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    tgMessageId: bigint('tg_message_id', { mode: 'bigint' }).notNull(),
    direction: text('direction').notNull(),
    body: text('body'),
    hasMedia: boolean('has_media').notNull().default(false),
    /**
     * Which message this one answers (0072) — Telegram's own id, resolved
     * through the (manager, peer, tg_message_id) index rather than an FK.
     * A reply can point at a message older than anything we imported, and an
     * FK would refuse the whole row instead of leaving one quote unresolved.
     */
    replyToTgMessageId: bigint('reply_to_tg_message_id', { mode: 'bigint' }),
    /** Who it was forwarded from, in Telegram's own words (0072). */
    fwdFrom: text('fwd_from'),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * When the manager was reminded that this incoming message is still
     * unanswered (migration 0053). Once per silence, never per sweep.
     */
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    /**
     * When the stored copy was last rewritten by a Telegram edit (0084).
     * NULL = never. The chat pulse watches maxima and counts, and an edit
     * is an UPDATE that would otherwise move neither — a corrected number
     * must reach the screen without waiting for an unrelated message.
     */
    editedAt: timestamp('edited_at', { withTimezone: true }),
  },
  (t) => [
    check('tg_messages_direction_check', sql`${t.direction} IN ('in', 'out')`),
    // Re-running the import adds nothing. Per MANAGER, because the same client
    // may talk to two of them and both threads are worth keeping.
    uniqueIndex('tg_messages_unique_idx').on(t.managerUserId, t.peerId, t.tgMessageId),
    index('tg_messages_client_idx').on(t.clientId, t.sentAt),
    // The round-20 scoped reads lead with the manager (migration 0048).
    index('tg_messages_manager_idx').on(t.managerUserId, t.clientId, t.sentAt),
    // A delete names message ids, not chats (0138, the agent's «deleted for both sides»).
    index('tg_messages_manager_message_idx').on(t.managerUserId, t.tgMessageId),
  ],
);

/**
 * How far each manager has READ each of their own Telegram dialogs
 * (migration 0071).
 *
 * Telegram pushes this as `UpdateReadHistoryInbox` the moment the manager
 * reads on any of their devices, so the CRM learns it without asking and
 * without anybody changing how they work. It is what turns one alarm into
 * three states — see `crm/waiting.ts` for the rule and why the signal is
 * Telegram's rather than «somebody opened the thread here».
 *
 * Keyed on (manager, peer) because a read is a fact about ONE person's own
 * dialog: two managers talking to the same customer each read their own.
 */
export const tgChatReads = pgTable(
  'tg_chat_reads',
  {
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    /** Telegram's own id — a high-water mark, so the test is `>=`. */
    lastReadTgMessageId: bigint('last_read_tg_message_id', { mode: 'bigint' }).notNull(),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.managerUserId, t.peerId] })],
);

/**
 * A manager's stored Telegram login, for live receiving.
 *
 * One row per manager and the row IS the record: there is exactly one current
 * session per account, and logging in again replaces it. Two live connections
 * on one personal account is what gets that account flagged, so the unique
 * constraint is a safety rule, not tidiness.
 *
 * `sessionEnc` is never a session string in the clear — see
 * `crm/telegram-session.ts` for what is done to it and why this one secret is
 * encrypted where every other credential here is hashed.
 */
export const tgAccounts = pgTable(
  'tg_accounts',
  {
    id: id(),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .unique()
      .references(() => users.id),
    /**
     * The Telegram phone, which need not be their login phone in this system.
     * UNIQUE (migration 0038): the invariant is one listener per TELEGRAM
     * ACCOUNT, and this is the key the listener looks itself up by. Two rows
     * for one number would be two locks and two connections.
     */
    tgPhone: text('tg_phone').notNull().unique(),
    /**
     * NULL once the manager disconnects (round 50): the credential is not
     * kept in a disabled row, it is destroyed. A row with no session can
     * never be started by the supervisor.
     */
    sessionEnc: text('session_enc'),
    status: text('status').notNull().default('active'),
    /**
     * Is this number used ONLY for clients (0064)?
     *
     * False by default, and that default is the design: on a personal number
     * an unknown chat becomes a question on a tray, on a work number it
     * becomes a lead by itself. The safe answer must be the one nobody has
     * to choose (owner: «shaxsiy raqam ham bor ish raqam ham bor, kalit
     * qilib ber har kim ozi tanlasin»).
     */
    workAccount: boolean('work_account').notNull().default(false),
    /** Heartbeat: a row is not a live connection, and the screen must tell them apart. */
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    lastError: text('last_error'),
    /**
     * When the last-week history pull finished (0070). NULL = owed: the
     * listener runs it once per CONNECT, and `saveAccount` clears it so a
     * reconnection pulls the week the bridge missed.
     */
    historyBackfilledAt: timestamp('history_backfilled_at', { withTimezone: true }),
    /**
     * The connected account's own @handle (0110), from getMe() in the
     * listener — verified, where `users.telegram_username` is only what
     * somebody typed, so it wins. `checkedAt` lets the website question stop
     * trusting it when nobody has confirmed it lately: a renamed handle can be
     * taken by a stranger, and a visitor must never be sent to one.
     */
    tgUsername: text('tg_username'),
    tgUsernameCheckedAt: timestamp('tg_username_checked_at', { withTimezone: true }),
    /**
     * The quiet-bridge alarm (0115, wms/crm/listener-quiet.ts): `quietOpen`
     * = «jim» was said and «qaytdi» has not been; `quietNotifiedAt` = when
     * «jim» was last said, kept after the bridge returns — the clock that
     * spaces one flapping listener's alarms out.
     */
    quietNotifiedAt: timestamp('quiet_notified_at', { withTimezone: true }),
    quietOpen: boolean('quiet_open').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('tg_accounts_status_check', sql`${t.status} IN ('active', 'stopped', 'signed_out')`),
  ],
);

/**
 * One question the website asked (0110): «who in this team is least busy?»,
 * and whom we offered. The OFFER — the arrival is a `lead_intakes` row
 * (channel 'site', external_id = the tag) written when the visitor
 * actually writes, which is what makes a tag single-use in the database.
 */
export const leadAssignments = pgTable(
  'lead_assignments',
  {
    id: id(),
    tag: text('tag').notNull().unique(),
    team: text('team').notNull(),
    topic: text('topic'),
    page: text('page'),
    lang: text('lang'),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    username: text('username').notNull(),
    /**
     * Could the system see the conversation this offer starts (a connected,
     * live account)? An offer nobody can confirm counts as work all day; one
     * that could have been confirmed and was not stops counting after 15 min.
     */
    capturable: boolean('capturable').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** The claim: who received the visitor, and the Telegram person the tag is bound to. */
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    confirmedUserId: uuid('confirmed_user_id').references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }),
    leadId: uuid('lead_id').references(() => leads.id),
    clientId: uuid('client_id').references(() => clients.id),
    /** The ranking at the moment of the pick — «nega Aliga?» from the record. */
    ranking: jsonb('ranking'),
  },
  (t) => [
    check('lead_assignments_tag_check', sql`${t.tag} ~ '^GSR-[A-Z0-9]{5,16}$'`),
    check('lead_assignments_team_check', sql`${t.team} IN ('cargo', 'buying', 'general')`),
    check(
      'lead_assignments_confirm_check',
      sql`${t.confirmedAt} IS NOT NULL OR (${t.confirmedUserId} IS NULL AND ${t.peerId} IS NULL AND ${t.leadId} IS NULL AND ${t.clientId} IS NULL)`,
    ),
    index('lead_assignments_user_idx').on(t.userId, t.createdAt.desc()),
    index('lead_assignments_confirmed_idx')
      .on(t.confirmedUserId, t.confirmedAt.desc())
      .where(sql`confirmed_at IS NOT NULL`),
    index('lead_assignments_created_idx').on(t.createdAt.desc()),
    index('lead_assignments_lead_idx').on(t.leadId).where(sql`lead_id IS NOT NULL`),
  ],
);

/**
 * Which chats belong in the CRM, when the automatic rule is not the answer.
 *
 * Per MANAGER: the same Telegram user can be a client in one person's phone
 * and a friend in another's, and neither of them answers for the other.
 *
 * It holds the narrowest thing a decision can be made from — an id, a display
 * name, a number if Telegram shows one — and never a message. A chat nobody
 * has said "yes" to must leave no trace of what was said in it.
 */
/**
 * Which numbers each connected account has a chat with — as HASHES.
 *
 * The owner asked that creating a lead, a deal or a client look back into
 * the connected Telegram accounts and offer an existing conversation. That
 * question can only be answered from a list of every chat an account holds,
 * and stored the obvious way that list is a copy of an employee's private
 * address book living in the company database.
 *
 * So it holds no name and no number: `phone_hash` is sha256 over the
 * normalised last nine digits with a pepper, which answers «is this number
 * one of them?» and nothing else. There is no query that turns this table
 * back into a list of people, which is the point (owner: «hash bilan qil»).
 *
 * Rows here never authorise a read. Finding a match only lets a screen say
 * «this manager has a chat with this number» — opening it still goes through
 * the same per-manager fence every other Telegram read uses (round 20).
 */
export const tgPeerIndex = pgTable(
  'tg_peer_index',
  {
    id: id(),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    /** sha256(normalised last 9 + pepper). Never the number itself. */
    phoneHash: text('phone_hash').notNull(),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('tg_peer_index_peer_uniq').on(t.managerUserId, t.peerId),
    index('tg_peer_index_hash_idx').on(t.phoneHash),
  ],
);

/**
 * One answer per chat, per manager — the tray's, the listener's or a door's.
 *
 * 0142 added `bound_via` and it is deliberately NOT declared here this
 * release: 'work_account' marks the listener's OWN lead binding for a hidden
 * number on a work number (chat-lead `phonelessLeadForChat`, his «1 a») — the
 * one binding nobody decided, which yields to a person, the book and a closed
 * lead — and NULL is every other row, round 113's website rule included
 * (which has no `decided_by` either, so the row's shape cannot tell them
 * apart). Drizzle names EVERY declared column in every INSERT, every bare
 * `.returning()` and every whole-row select, and this table is read whole-row
 * by the tray, the bot's stranger buttons and the minting door: declared, the
 * column would turn all of them into a 42703 one migration behind (#472,
 * 0127's reason). So it is written by one raw statement in chat-lead and read
 * through `to_jsonb(row)` (`boundViaSql` — NULL, never 42703, on an old
 * schema). A LATER release may declare it once 0142 is everywhere. Fenced by
 * tests/unit/chat-rule-bound-via.test.ts.
 */
export const tgChatRules = pgTable(
  'tg_chat_rules',
  {
    id: id(),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    /** pending (a scan found it) · include (store it) · exclude (never ask again). */
    decision: text('decision').notNull().default('pending'),
    clientId: uuid('client_id').references(() => clients.id),
    /**
     * An included chat may belong to an open LEAD instead (0065) — the answer
     * «this is business, but they are nobody yet» the tray could not give.
     */
    leadId: uuid('lead_id').references(() => leads.id),
    /** A snapshot for the screen, refreshed by a scan — not kept in step. */
    peerTitle: text('peer_title'),
    peerPhone: text('peer_phone'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('tg_chat_rules_decision_check', sql`${t.decision} IN ('pending', 'include', 'exclude')`),
    // An included chat must name SOMEBODY — a client or an open lead (0065,
    // widened from client-only). Without it a rule could promise a message a
    // home it does not have; `tg_messages` carries the twin of this check.
    check(
      'tg_chat_rules_include_check',
      sql`${t.decision} <> 'include' OR ${t.clientId} IS NOT NULL OR ${t.leadId} IS NOT NULL`,
    ),
    uniqueIndex('tg_chat_rules_unique_idx').on(t.managerUserId, t.peerId),
    index('tg_chat_rules_pending_idx').on(t.managerUserId, t.decision),
  ],
);

/**
 * A reply waiting to go out through a manager's Telegram — phase 4.
 *
 * A queue rather than a direct send, because only ONE process may hold a
 * connection to an account and that process is the listener. The web app
 * writes here; the listener applies the rate limits and sends.
 *
 * `status` is explicit and the screens must respect it: a queued row is not a
 * delivered message, and if the bridge is down the client is still waiting.
 */
export const tgOutbox = pgTable(
  'tg_outbox',
  {
    id: id(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    /** Whose account it goes out from — whose name the client sees on it. */
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    body: text('body').notNull(),
    status: text('status').notNull().default('queued'),
    queuedBy: uuid('queued_by')
      .notNull()
      .references(() => users.id),
    queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** Telegram's id once it exists, to reconcile with the echoed copy. */
    tgMessageId: bigint('tg_message_id', { mode: 'bigint' }),
    /** One file per message; body doubles as its caption (may be empty then). */
    attachmentId: uuid('attachment_id').references(() => attachments.id),
    /** The message this reply quotes (0072) — Telegram's id, as incoming. */
    replyToTgMessageId: bigint('reply_to_tg_message_id', { mode: 'bigint' }),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
  },
  (t) => [
    check(
      'tg_outbox_status_check',
      sql`${t.status} IN ('queued', 'sending', 'sent', 'failed', 'cancelled')`,
    ),
    // A blank send would still cost a rate-limit slot on a personal account;
    // a photo with no caption is a real message.
    check('tg_outbox_body_check', sql`length(btrim(${t.body})) > 0 OR ${t.attachmentId} IS NOT NULL`),
    index('tg_outbox_queue_idx').on(t.managerUserId, t.status, t.queuedAt),
    index('tg_outbox_client_idx').on(t.clientId, t.queuedAt),
  ],
);

// ---------------------------------------------------------------------------
// Hisoblash — a calculation JOB standing in the VED queue, with a clock
//
// Round 28's ask, in the owner's words: «VED xodimlarim qanchada hisoblab
// berayotganini bilishim kerak». The VED module (phase A, migration 0085)
// widened it from «price this card» to the consignment itself: which service
// is being asked for (section), the route, the weight and volume, the goods
// (calc_request_items), and the materials the seller sent — ONE crm_activity
// note holding the text and every file.
//
// The deadline scales with item_count (30 min a line, two hours at the cap)
// and the speed report is requested_at → completed_at. completed_via says HOW
// it ended: 'lines' = the calculation was saved on the deal (the honest end),
// 'task' = closed by hand, 'returned' = handed back for missing information.
// **Every speed figure must exclude 'returned'**, or a person who bounces
// everything back in ninety seconds is the fastest calculator in the company.
//
// assignee_id and task_id are nullable because the queue owns assignment: a
// request nobody can be given (nobody holds `ved.docs`) is still a request.
// section and source are nullable because rows written before 0085 never said.
// ---------------------------------------------------------------------------

export const calcRequests = pgTable(
  'calc_requests',
  {
    id: id(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id),
    assigneeId: uuid('assignee_id').references(() => users.id),
    itemCount: integer('item_count').notNull(),
    taskId: uuid('task_id').references(() => tasks.id),
    /** yolkira | rastamojka | podklyuch — which service is being priced. */
    section: text('section'),
    fromCity: text('from_city'),
    toCity: text('to_city'),
    weightKg: numeric('weight_kg', { precision: 12, scale: 3 }),
    volumeM3: numeric('volume_m3', { precision: 12, scale: 3 }),
    /** card | bot — which door it came in through. */
    source: text('source'),
    /** The materials, as sent: one crm_activity note with its attachments. */
    noteId: uuid('note_id').references(() => crmActivities.id, { onDelete: 'set null' }),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    takenAt: timestamp('taken_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    completedBy: uuid('completed_by').references(() => users.id),
    completedVia: text('completed_via'),
    /** Why it was handed back — mandatory on the 'returned' ending. */
    returnReason: text('return_reason'),
    /** The answer: phase A records the figure, phase B seals the breakdown. */
    answerAmount: numeric('answer_amount', { precision: 14, scale: 2 }),
    answerCurrency: text('answer_currency'),
    answerNote: text('answer_note'),
    /** The VED's own note on a «Готово» answer (0124, his 9a): how the figure
     * was reached, for the VED and leadership — NEVER the seller, who reads
     * `answer_note` in Telegram and on the card. */
    answerInternalNote: text('answer_internal_note'),
    /** Stamped by the sweep so a late calculation is announced exactly once. */
    overdueNotifiedAt: timestamp('overdue_notified_at', { withTimezone: true }),
    /** How many prices this request has sealed (phase B). 0 = none yet. */
    currentVersionNo: integer('current_version_no').notNull().default(0),
    /** A correction is a NEW request seeded from the sealed one, never a
     * re-opening — clearing `completed_at` would re-arm the sweep, the clock
     * and the manual ending against a request with a locked price behind it. */
    supersedesRequestId: uuid('supersedes_request_id').references((): AnyPgColumn => calcRequests.id, {
      onDelete: 'set null',
    }),
    /** Which freight column prices this job — chosen, never inferred. */
    freightZone: text('freight_zone'),
    /** The proposal claims its request so two presses cannot both spend a call. */
    aiProposalStartedAt: timestamp('ai_proposal_started_at', { withTimezone: true }),
    /**
     * Origin certificate present? Default TRUE by the owner's own answer —
     * without one the 28.02.2026 additional duty adds 5-20 % by value band,
     * so the flag flips the whole calculation. Inheritable per group (a
     * sborniy truck mixes senders).
     */
    hasCertificate: boolean('has_certificate').notNull().default(true),
    /**
     * The BHM step scale prices a DECLARATION and this system prices a
     * REQUEST — usually the same thing, not always. A typed override wins
     * over the computed tier; NULL means «compute it».
     */
    feeOverrideUsd: numeric('fee_override_usd', { precision: 12, scale: 2 }),
    /**
     * The revision clock (0092). The seal and both confirm doors compute on
     * pool reads (#714 keeps loadWorkspace out of transactions), so their
     * write tx compares this integer under FOR UPDATE to know the workspace
     * they computed still stands. Every mutator bumps it; a millisecond
     * timestamp collides, a counter cannot.
     */
    rev: integer('rev').notNull().default(0),
    /**
     * The revision the machine's pass or the seller's own addition left (0139,
     * his 1.9 a). Equal to `rev` = no person has written since, which is «VED
     * hali boshlamagan»; behind it for good once a person saves. NULL = not
     * known (requests before 0139, corrections — a correction is the VED's
     * job). The landing writes 0, rev's own default. One mover:
     * `advanceHandsOffInTx`, inside the save that earns it.
     */
    handsoffRev: integer('handsoff_rev'),
    /**
     * A machine pass owed or running (0139): the revision it was queued at,
     * when, and its own pg-boss job — «busy» is «that job is alive», never a
     * time window. Set by `queueCalcPrefill` on whichever queue the section
     * names and cleared by that queue's settle. Neither moves `rev`.
     */
    aiPassRev: integer('ai_pass_rev'),
    aiPassAt: timestamp('ai_pass_at', { withTimezone: true }),
    aiPassJob: uuid('ai_pass_job'),
    /*
     * `intake_door` (0141, docs/IKKI-ESHIK.md §0) — 'plain' | 'ai' | NULL,
     * which of the bot's two doors the job came in through — is deliberately
     * NOT declared here this release, as 0127's three `crm_activities`
     * columns were not. Drizzle names EVERY declared column in every INSERT
     * (an absent value is rendered `default`), in a bare `.returning()` and in
     * every whole-row select (`db.query.calcRequests.findFirst`, `.select()`),
     * and those are every calc writer and reader in the app: declared, each
     * would be a 42703 on a database one migration behind (#472), and the
     * landing would answer `server_behind` — exactly what §0.4 forbids. So it
     * lives in raw SQL only, through ONE module (`wms/calc/intake-door.ts`):
     * written by `stampIntakeDoorInTx` behind a probe, read everywhere through
     * `to_jsonb(row)->>'intake_door'` (NULL, not 42703, on an old schema).
     * Fenced by tests/unit/intake-door-wire.test.ts. A LATER release, once
     * 0141 is everywhere, may declare it.
     */
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'calc_requests_ai_pass_check',
      sql`(${t.aiPassRev} IS NULL) = (${t.aiPassAt} IS NULL) AND (${t.aiPassRev} IS NULL) = (${t.aiPassJob} IS NULL)`,
    ),
    check(
      'calc_requests_fee_override_check',
      sql`${t.feeOverrideUsd} IS NULL OR (${t.feeOverrideUsd} >= 0 AND ${t.feeOverrideUsd} <> 'NaN'::numeric)`,
    ),
    check('calc_requests_entity_check', sql`${t.entityType} IN ('deal', 'lead')`),
    check(
      'calc_requests_internal_note_check',
      sql`${t.answerInternalNote} IS NULL OR ${t.answerInternalNote} ~ '\\S'`,
    ),
    check('calc_requests_items_check', sql`${t.itemCount} BETWEEN 0 AND 1000`),
    check(
      'calc_requests_via_check',
      sql`${t.completedVia} IS NULL OR ${t.completedVia} IN ('lines', 'task', 'returned', 'sealed')`,
    ),
    check(
      'calc_requests_section_check',
      sql`${t.section} IS NULL OR ${t.section} IN ('yolkira', 'rastamojka', 'podklyuch')`,
    ),
    check(
      'calc_requests_source_check',
      sql`${t.source} IS NULL OR ${t.source} IN ('card', 'bot')`,
    ),
    // Read by the attachment gate on every file render (see access.ts).
    index('calc_requests_note_idx').on(t.noteId),
    index('calc_requests_assignee_idx').on(t.assigneeId, t.requestedAt),
    // Read by `stampCalcLink` inside createReceipt's transaction (phase E1).
    index('calc_requests_entity_idx').on(t.entityType, t.entityId),
    // The history's answer rows (0124, his 8a).
    index('calc_requests_answer_idx')
      .on(t.completedAt.desc())
      .where(sql`${t.completedVia} = 'task' AND ${t.answerAmount} IS NOT NULL`),
  ],
);

/**
 * The goods a request carries, at the grain the client's own invoice comes in.
 *
 * Phase B groups these by TNVED code; a group is a layer OVER items and is
 * born there, because a grouping proposed by a model at submit time would be
 * load-bearing before anybody confirmed it. `seq` is the seller's ordering and
 * never moves — phase B's groups refer to items by position.
 */
export const calcRequestItems = pgTable(
  'calc_request_items',
  {
    id: id(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => calcRequests.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    name: text('name').notNull(),
    quantity: numeric('quantity', { precision: 12, scale: 3 }),
    unit: text('unit'),
    weightKg: numeric('weight_kg', { precision: 12, scale: 3 }),
    volumeM3: numeric('volume_m3', { precision: 12, scale: 3 }),
    amount: numeric('amount', { precision: 14, scale: 2 }),
    currency: text('currency'),
    /** Filled from the TNVED memory at intake, before any model is asked. */
    tnvedCode: text('tnved_code'),
    note: text('note'),
    /** Which group prices it (phase B). A group is a layer OVER items. */
    groupId: uuid('group_id').references((): AnyPgColumn => calcGroups.id, { onDelete: 'set null' }),
    /**
     * The ITEM is the priced unit.
     *
     * The owner's law: a baza is per PRODUCT and one TNVED code holds several
     * products with different bazas — so the customs value is a SUM over
     * items, never one baza times the group's totals. Two products under one
     * code at $8/kg and $3/kg priced at either number is ±45 %.
     */
    bazaUsd: numeric('baza_usd', { precision: 14, scale: 4 }),
    bazaBasis: text('baza_basis'),
    /**
     * 'dictionary' | 'typed' | 'import' | 'memory' — never 'ai'.
     *
     * 'import' is the customs service's OWN recorded price for this code,
     * chosen by name similarity and still confirmed by a person (0094);
     * 'memory' is a price a VED person already SEALED on an earlier job
     * (0096). A model may propose a ROW; a model's own number has nowhere
     * to land.
     */
    bazaSource: text('baza_source'),
    /**
     * The law's own measure (0092): the quantity in the unit the code's duty
     * is per, for the four units no other column holds. kg / dona / 1000_dona
     * deliberately stay on weight_kg / quantity — one home per fact. Written
     * and cleared only as a PAIR (a quantity is a statement IN a unit).
     */
    measureUnit: text('measure_unit'),
    measureQty: numeric('measure_qty', { precision: 14, scale: 4 }),
    /**
     * WHICH customs declaration row filled this baza (0094).
     *
     * Provenance for the 📥 chip and for the picker's «shu qatordan» record.
     * ON DELETE SET NULL: retiring an old quarter must not take a priced
     * calculation down with it — and deliberately NO CHECK mentions this
     * column, because a CHECK spanning an ON DELETE SET NULL column cannot
     * coexist with it (#809).
     */
    importRowId: bigint('import_row_id', { mode: 'bigint' }).references(
      (): AnyPgColumn => customsImportRows.id,
      { onDelete: 'set null' },
    ),
    /**
     * WHICH SEALED item a baza was copied from (0096) — the 🧠 chip's title.
     *
     * The AI-VED memory is the sealed record itself and not a second copy of
     * it (`lgotaLastByCode`'s rule): a stored copy of a price can disagree
     * with the seal it came from and nothing could say which is true. This
     * column is the pointer BACK, so the VED reading a filled baza can see
     * whose confirmation put it there. Self-FK, ON DELETE SET NULL, and — like
     * `import_row_id` — no CHECK may mention it (#809).
     */
    memoryItemId: uuid('memory_item_id').references((): AnyPgColumn => calcRequestItems.id, {
      onDelete: 'set null',
    }),
    /**
     * The model's one-line reason for choosing THIS declaration (0096, owed
     * since #909). Words, never a number: a pick and the deterministic
     * auto-fill used to land identically and the VED could not tell them
     * apart.
     */
    bazaReason: text('baza_reason'),
    /** The name the sealed memory searches on — lower-cased, whitespace
     * collapsed. Written by `itemNameNorm` at every writer, never a trigger. */
    nameNorm: text('name_norm'),
  },
  (t) => [
    uniqueIndex('calc_request_items_seq_idx').on(t.requestId, t.seq),
    index('calc_request_items_group_idx').on(t.groupId),
    check(
      'calc_items_baza_basis_check',
      // 'm3' since 0125 (his 19a): an m³ baza reads the row's own volume_m3.
      sql`${t.bazaBasis} IS NULL OR ${t.bazaBasis} IN ('unit', 'kg', 'm3', 'm2', 'juft', 'litr')`,
    ),
    check(
      'calc_items_baza_source_check',
      sql`${t.bazaSource} IS NULL OR ${t.bazaSource} IN ('dictionary', 'typed', 'import', 'memory')`,
    ),
    check(
      'calc_items_measure_unit_check',
      sql`${t.measureUnit} IS NULL OR ${t.measureUnit} IN ('juft', 'litr', 'm2', 'sm3')`,
    ),
    check(
      'calc_items_measure_qty_check',
      sql`${t.measureQty} IS NULL OR (${t.measureQty} > 0 AND ${t.measureQty} <> 'NaN'::numeric)`,
    ),
    check(
      'calc_items_measure_pair_check',
      sql`(${t.measureUnit} IS NULL) = (${t.measureQty} IS NULL)`,
    ),
  ],
);

/**
 * A product's customs valuation — the «baza», versioned by the date it took
 * effect (VED phase B, migration 0086).
 *
 * `fx_rates`' shape, with one deliberate departure written into the reader:
 * there is NO earliest-row fallback. fx_rates falls back because a cost
 * entered before the first rate still has to convert; here a missing baza
 * means «nobody has ever priced this product», and inventing a number for it
 * is the class of defect this whole module exists to remove.
 *
 * Keyed on `product_key` — the same `productKey()` normaliser the TNVED
 * memory uses — because one TNVED code holds several products with different
 * bazas, so the value belongs to the PRODUCT and the rates below to the CODE.
 */
export const calcBazas = pgTable(
  'calc_bazas',
  {
    id: id(),
    productKey: text('product_key').notNull(),
    label: text('label').notNull(),
    tnvedCode: text('tnved_code'),
    bazaUsd: numeric('baza_usd', { precision: 14, scale: 4 }).notNull(),
    /** 'unit' | 'kg' — what the number is per. */
    basis: text('basis').notNull(),
    effectiveDate: date('effective_date').notNull(),
    note: text('note'),
    enteredBy: uuid('entered_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    // No sm3 on purpose: nothing is VALUED per cm³ of displacement — a
    // vehicle's baza is its invoice price per dona (0092).
    check('calc_bazas_basis_check', sql`${t.basis} IN ('unit', 'kg', 'm3', 'm2', 'juft', 'litr')`),
    check('calc_bazas_value_check', sql`${t.bazaUsd} > 0`),
    uniqueIndex('calc_bazas_key_date_unique').on(t.productKey, t.effectiveDate),
  ],
);

/**
 * A TNVED code's rates, versioned the same way and learned from corrections —
 * but only when a person says so. `source` tells a taught rate from a typed
 * one; a rate learned silently from every seal would learn a one-off
 * lgota-driven number and then quietly price the next job with it.
 */
export const calcRates = pgTable(
  'calc_rates',
  {
    id: id(),
    tnvedCode: text('tnved_code').notNull(),
    dutyPct: numeric('duty_pct', { precision: 6, scale: 3 }).notNull().default('0'),
    vatPct: numeric('vat_pct', { precision: 6, scale: 3 }).notNull().default('0'),
    feeUsd: numeric('fee_usd', { precision: 12, scale: 2 }).notNull().default('0'),
    /**
     * How PP-3818 prices this code: advalor (BQ × %), specific (Miqdor × T),
     * max (the greater of the two — 198 rows), plus (their sum — the vehicle
     * rows). `duty_pct` alone can store the 20 and silently lose the $3/dona
     * floor, which on light goods IS the duty.
     */
    dutyMode: text('duty_mode').notNull().default('advalor'),
    dutySpecific: numeric('duty_specific', { precision: 12, scale: 4 }),
    /** The law's own unit vocabulary. The engine prices kg/dona/1000_dona and
     * refuses the rest (`unit_unsupported`) — the dictionary stores all seven,
     * because dropping litr rows would answer «no rate» about priced codes. */
    dutyUnit: text('duty_unit'),
    effectiveDate: date('effective_date').notNull(),
    source: text('source').notNull().default('manual'),
    note: text('note'),
    enteredBy: uuid('entered_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('calc_rates_source_check', sql`${t.source} IN ('manual', 'correction', 'pp3818')`),
    check(
      'calc_rates_pct_check',
      sql`${t.dutyPct} >= 0 AND ${t.dutyPct} <= 100 AND ${t.vatPct} >= 0 AND ${t.vatPct} <= 100 AND ${t.feeUsd} >= 0`,
    ),
    check('calc_rates_duty_mode_check', sql`${t.dutyMode} IN ('advalor', 'specific', 'max', 'plus')`),
    check(
      'calc_rates_duty_unit_check',
      sql`${t.dutyUnit} IS NULL OR ${t.dutyUnit} IN ('kg', 'dona', 'litr', 'juft', '1000_dona', 'sm3', 'm2')`,
    ),
    check(
      'calc_rates_specific_check',
      sql`${t.dutySpecific} IS NULL OR (${t.dutySpecific} >= 0 AND ${t.dutySpecific} <> 'NaN'::numeric)`,
    ),
    // Two-directional: 'advalor' carries no specific half, every other mode
    // carries both — one direction alone lets a 'max' row lose its floor.
    check(
      'calc_rates_mode_pair_check',
      sql`((${t.dutyMode} = 'advalor') = (${t.dutySpecific} IS NULL)) AND ((${t.dutyMode} = 'advalor') = (${t.dutyUnit} IS NULL))`,
    ),
    uniqueIndex('calc_rates_code_date_unique').on(t.tnvedCode, t.effectiveDate),
  ],
);

/**
 * Lowered import duties (lgotas) by TNVED prefix, each with its act and its
 * dates (0173). A SUGGESTION source: the calculation shows the rows that cover
 * a block's code and a person applies one — no reader takes a duty from here
 * by itself. `checked_*` = somebody at the company compared it with the act.
 */
export const calcLgotas = pgTable(
  'calc_lgotas',
  {
    id: id(),
    seedKey: text('seed_key').unique(),
    codePrefix: text('code_prefix').notNull(),
    exceptPrefixes: text('except_prefixes').array().notNull().default(sql`'{}'`),
    /** NULL = the act says nothing about the duty (it frees the VAT). */
    dutyPct: numeric('duty_pct', { precision: 6, scale: 3 }),
    vatFree: boolean('vat_free').notNull().default(false),
    goods: text('goods'),
    condition: text('condition'),
    act: text('act').notNull(),
    actUrl: text('act_url'),
    validFrom: date('valid_from').notNull(),
    /** The last day it covers; NULL = no end. */
    validTo: date('valid_to'),
    active: boolean('active').notNull().default(true),
    checkedBy: uuid('checked_by').references(() => users.id),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    enteredBy: uuid('entered_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('calc_lgotas_code_check', sql`${t.codePrefix} ~ '^[0-9]{2,10}$'`),
    check('calc_lgotas_pct_check', sql`${t.dutyPct} IS NULL OR (${t.dutyPct} >= 0 AND ${t.dutyPct} <= 100)`),
    check('calc_lgotas_says_check', sql`${t.dutyPct} IS NOT NULL OR ${t.vatFree}`),
    check('calc_lgotas_dates_check', sql`${t.validTo} IS NULL OR ${t.validTo} >= ${t.validFrom}`),
    check('calc_lgotas_checked_check', sql`(${t.checkedBy} IS NULL) = (${t.checkedAt} IS NULL)`),
    index('calc_lgotas_code_idx').on(t.codePrefix),
  ],
);

/**
 * The owner's own freight table, as LOWER BOUNDS: a row is «this density and
 * up, until the next row».
 *
 * Seeded with the eleven rows he wrote and not one more. His table has a hole
 * at 900-999 kg/m³, lists 700 twice and steps from $320/m³ to $0.55/kg at
 * 1000 — and every one of those is money (30 m³ at 950 kg/m³ is $9,600 or
 * $15,675 depending on the reading), so the engine REFUSES an uncovered
 * density rather than choosing the cheaper band on his behalf.
 */
export const calcFreightTariffs = pgTable(
  'calc_freight_tariffs',
  {
    id: id(),
    /** 'cn' (Yiwu and Guangzhou share his column) | 'kashgar'. */
    zone: text('zone').notNull(),
    minDensity: numeric('min_density', { precision: 10, scale: 2 }).notNull(),
    /**
     * The band's top, inclusive. NULL is the open-ended ≥1000 row.
     *
     * A band that knew only its floor would answer every density, and his
     * table does not answer every density — it has a hole at 900-999. The
     * top bound is what lets the lookup refuse instead of guessing.
     */
    maxDensity: numeric('max_density', { precision: 10, scale: 2 }),
    priceUsd: numeric('price_usd', { precision: 10, scale: 4 }).notNull(),
    /** The ≥1000 kg/m³ rows are charged per kilogram, not per cube. */
    perKg: boolean('per_kg').notNull().default(false),
    effectiveDate: date('effective_date').notNull(),
    enteredBy: uuid('entered_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('calc_freight_price_check', sql`${t.priceUsd} > 0`),
    check(
      'calc_freight_density_check',
      sql`${t.minDensity} >= 0 AND (${t.maxDensity} IS NULL OR ${t.maxDensity} >= ${t.minDensity})`,
    ),
    uniqueIndex('calc_freight_zone_band_date_unique').on(t.zone, t.minDensity, t.effectiveDate),
  ],
);

/**
 * One row per freight tariff LIST (0154, docs/TARIF-ROYXAT.md): a zone's column from a date is every
 * `calc_freight_tariffs` row of that zone and date. Who saved it and when — the page prints it. Read only after
 * `tariffListsReady()` says the table exists; written only by `wms/calc/tariff-list.ts`.
 */
export const calcTariffLists = pgTable(
  'calc_tariff_lists',
  {
    zone: text('zone').notNull(),
    effectiveDate: date('effective_date').notNull(),
    savedBy: uuid('saved_by').references(() => users.id, { onDelete: 'set null' }),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
    /** A record 0154 wrote for a list typed row by row before it — never «saved by» one person. */
    backfilled: boolean('backfilled').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.zone, t.effectiveDate] })],
);

/**
 * Notes about ONE truck or ONE factory trip — the «Lenta» tab (0157, 0158; docs/PARTIYA-LENTA.md). Written only by
 * `wms/lenta/notes.ts`. The id
 * comes from the form (a repeated press is one note); a deletion keeps the row and hides the text.
 */
export const batchNotes = pgTable(
  'batch_notes',
  {
    id: uuid('id').primaryKey(),
    batchId: uuid('batch_id').references(() => batches.id, { onDelete: 'cascade' }),
    pickupId: uuid('pickup_id').references((): AnyPgColumn => pickups.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    pinnedAt: timestamp('pinned_at', { withTimezone: true }),
    pinnedBy: uuid('pinned_by').references(() => users.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references(() => users.id),
  },
  (t) => [
    check('batch_notes_body_check', sql`length(btrim(${t.body})) BETWEEN 1 AND 4000`),
    check('batch_notes_owner_check', sql`num_nonnulls(${t.batchId}, ${t.pickupId}) = 1`),
    index('batch_notes_batch_idx').on(t.batchId, t.createdAt),
    index('batch_notes_pickup_idx').on(t.pickupId, t.createdAt).where(sql`${t.pickupId} IS NOT NULL`),
  ],
);

/**
 * The groups a calculation is made of.
 *
 * A group carries what is genuinely per-CODE: the code, its rates, and the
 * lgota decided for THIS calculation (the same code is exempt on one job and
 * not on the next — the owner's «goh unday goh bunday»). What it does not
 * carry is the baza: that is per product and lives on the items.
 *
 * `rate_source` is the fence that keeps «AI advises, never decides» true —
 * its legal values are 'dictionary' and 'typed', so a model's estimate has
 * nowhere to land. `ai_duty_pct` is kept for the record and read by nothing.
 */
export const calcGroups = pgTable(
  'calc_groups',
  {
    id: id(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => calcRequests.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    label: text('label').notNull(),
    tnvedCode: text('tnved_code'),
    dutyPct: numeric('duty_pct', { precision: 6, scale: 3 }),
    vatPct: numeric('vat_pct', { precision: 6, scale: 3 }),
    feeUsd: numeric('fee_usd', { precision: 12, scale: 2 }),
    rateSource: text('rate_source'),
    /** NULL reads as 'advalor', so every group sealed before 0091 keeps
     * meaning exactly what it meant. */
    dutyMode: text('duty_mode'),
    dutySpecific: numeric('duty_specific', { precision: 12, scale: 4 }),
    dutyUnit: text('duty_unit'),
    /** NULL means none — excise names a short list of goods. */
    excisePct: numeric('excise_pct', { precision: 6, scale: 3 }),
    /**
     * A SPECIFIC excise (0131): `excise_specific` $ per `excise_unit` — beer
     * per litre, cigarettes per thousand. One fact in two columns (the pair
     * CHECK), and never beside `excise_pct` (one shape per group). All three
     * NULL is «unanswered»; `excise_pct` 0 is «aksiz yo'q».
     */
    exciseSpecific: numeric('excise_specific', { precision: 14, scale: 4 }),
    exciseUnit: text('excise_unit'),
    /** NULL inherits the request's answer. */
    hasCertificate: boolean('has_certificate'),
    dutyFree: boolean('duty_free').notNull().default(false),
    vatFree: boolean('vat_free').notNull().default(false),
    aiProposed: boolean('ai_proposed').notNull().default(false),
    aiConfidence: text('ai_confidence'),
    /** The model's ESTIMATE. Recorded, never multiplied. */
    aiDutyPct: numeric('ai_duty_pct', { precision: 6, scale: 3 }),
    /**
     * The model's own words, kept as their own value (phase E1).
     *
     * `ai_duty_pct` alone cannot answer «did the VED change anything» — the
     * grouping and the code are what a person most often corrects, and a diff
     * nobody kept is not a diff. Written by `applyProposal`, read by the
     * control screen, multiplied by nothing.
     */
    aiProposal: jsonb('ai_proposal'),
    /**
     * The warnings that stood on the screen at the moment ✅ was pressed.
     *
     * Not re-derivable: the dictionaries move, so today's warnings are not
     * the ones that person confirmed over. This is the owner's «ko'rmasdan
     * tasdiqlagan» question, recorded at the only moment it is answerable.
     */
    confirmedWarnings: jsonb('confirmed_warnings'),
    /** single | bulk — «Hammasini tasdiqlash» is a different act. */
    confirmVia: text('confirm_via'),
    confirmedBy: uuid('confirmed_by').references(() => users.id),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'calc_groups_confirm_via_check',
      sql`${t.confirmVia} IS NULL OR ${t.confirmVia} IN ('single', 'bulk', 'phone')`,
    ),
    // A ✅ must not outlive the numbers it was about. TWO writers clear it —
    // `unconfirm()` and the clear `setGroupRates` inlines — and this CHECK is
    // what makes forgetting the second one loud instead of silent.
    check(
      'calc_groups_confirm_pair_check',
      sql`${t.confirmVia} IS NULL OR ${t.confirmedAt} IS NOT NULL`,
    ),
    check(
      'calc_groups_rate_source_check',
      sql`${t.rateSource} IS NULL OR ${t.rateSource} IN ('dictionary', 'typed')`,
    ),
    check(
      'calc_groups_confidence_check',
      sql`${t.aiConfidence} IS NULL OR ${t.aiConfidence} IN ('high', 'medium', 'low')`,
    ),
    check(
      'calc_groups_duty_mode_check',
      sql`${t.dutyMode} IS NULL OR ${t.dutyMode} IN ('advalor', 'specific', 'max', 'plus')`,
    ),
    check(
      'calc_groups_duty_unit_check',
      sql`${t.dutyUnit} IS NULL OR ${t.dutyUnit} IN ('kg', 'dona', 'litr', 'juft', '1000_dona', 'sm3', 'm2')`,
    ),
    check(
      'calc_groups_specific_check',
      sql`${t.dutySpecific} IS NULL OR (${t.dutySpecific} >= 0 AND ${t.dutySpecific} <> 'NaN'::numeric)`,
    ),
    check(
      'calc_groups_excise_check',
      sql`${t.excisePct} IS NULL OR (${t.excisePct} >= 0 AND ${t.excisePct} <= 100)`,
    ),
    check(
      'calc_groups_excise_specific_check',
      sql`${t.exciseSpecific} IS NULL OR (${t.exciseSpecific} >= 0 AND ${t.exciseSpecific} <> 'NaN'::numeric)`,
    ),
    check(
      'calc_groups_excise_unit_check',
      sql`${t.exciseUnit} IS NULL OR ${t.exciseUnit} IN ('kg', 'dona', 'litr', 'juft', '1000_dona', 'sm3', 'm2')`,
    ),
    check('calc_groups_excise_pair_check', sql`(${t.exciseSpecific} IS NULL) = (${t.exciseUnit} IS NULL)`),
    check(
      'calc_groups_excise_one_shape_check',
      sql`NOT (${t.excisePct} IS NOT NULL AND ${t.exciseSpecific} IS NOT NULL)`,
    ),
    // The dictionary's pair rule, read through the NULL-means-advalor lens.
    check(
      'calc_groups_mode_pair_check',
      sql`((coalesce(${t.dutyMode}, 'advalor') = 'advalor') = (${t.dutySpecific} IS NULL)) AND ((coalesce(${t.dutyMode}, 'advalor') = 'advalor') = (${t.dutyUnit} IS NULL))`,
    ),
    uniqueIndex('calc_groups_seq_unique').on(t.requestId, t.seq),
  ],
);

/** CCT and whatever else this job needs, pointing at the EXISTING cost-type
 * dictionary so phase E compares like with like. */
export const calcExtras = pgTable(
  'calc_extras',
  {
    id: id(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => calcRequests.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    costTypeId: uuid('cost_type_id').references(() => costTypes.id),
    label: text('label').notNull(),
    amountUsd: numeric('amount_usd', { precision: 14, scale: 2 }).notNull(),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    check('calc_extras_amount_check', sql`${t.amountUsd} >= 0`),
    uniqueIndex('calc_extras_seq_unique').on(t.requestId, t.seq),
  ],
);

/**
 * THE SEAL — an immutable, versioned, priced document. Never updated.
 *
 * `load_plan_versions`' shape: snapshots plus a `current_version_no` pointer
 * on the parent. It carries the freight row's IDENTITY rather than an FK
 * alone, because the tariff will be edited and an old quote must go on
 * reading its own numbers; `breakdown` holds the whole calculation so phase E
 * can compare a year-old quote with what the truck actually cost.
 *
 * Two concessions, two columns, because they mean different things: a BAND
 * OVERRIDE is the VED's judgement about the cargo, a DISCOUNT is a price
 * concession to this client — and it is the second that phase D reads when it
 * withdraws the seller's right to add anything on top.
 */
/**
 * Dictionary 4 — the SELLING price book (docs/VED.md phase C).
 *
 * Keyed on the TNVED CODE and deliberately not on a product name. The spec
 * says «product/category» and the owner's example is the bare word
 * «monitor», while the warehouse types «Монитор 27 дюйм» — a code is the
 * category grain, it is confirmed by a person before anything can be sealed
 * with it, and it needs no new column on the items.
 *
 * It holds what we CHARGE, which is not what a calculation COST: the sealed
 * price is the floor the seller's price sits above (law 4).
 */
export const calcPriceBook = pgTable(
  'calc_price_book',
  {
    id: id(),
    tnvedCode: text('tnved_code').notNull(),
    /** What the owner reads. «Monitorlar», not «8528520000». */
    label: text('label').notNull(),
    priceUsd: numeric('price_usd', { precision: 14, scale: 4 }).notNull(),
    unit: text('unit').notNull().default('m3'),
    effectiveDate: date('effective_date').notNull(),
    note: text('note'),
    enteredBy: uuid('entered_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('calc_price_book_unit_check', sql`${t.unit} IN ('m3', 'kg')`),
    check(
      'calc_price_book_value_check',
      sql`${t.priceUsd} > 0 AND ${t.priceUsd} <> 'NaN'::numeric`,
    ),
    uniqueIndex('calc_price_book_code_date_unique').on(t.tnvedCode, t.effectiveDate),
  ],
);

/**
 * What was actually OFFERED to a client, and for how much.
 *
 * A sealed version is what the calculation cost; this is what the seller told
 * the customer. They are different numbers by design, and this is the one the
 * price book learns from — and the one that answers «what did we quote this
 * client last time», which nothing could answer before.
 */
export const calcOffers = pgTable(
  'calc_offers',
  {
    id: id(),
    /** The sealed-floor anchor (phase C). NULL on a Готово-answered offer. */
    versionId: uuid('version_id').references((): AnyPgColumn => calcVersions.id, {
      onDelete: 'cascade',
    }),
    /**
     * The ANSWER anchor (phase 4, 0093): the offer stands on a completed
     * request's typed Готово figure instead of a sealed version — production's
     * only price while the dictionaries are empty. Exactly one of the two
     * anchors is set (CHECK below); the floor is `answer_amount`.
     */
    requestId: uuid('request_id').references((): AnyPgColumn => calcRequests.id, {
      onDelete: 'cascade',
    }),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    clientPriceUsd: numeric('client_price_usd', { precision: 14, scale: 2 }).notNull(),
    /**
     * TRUE when the seller quoted BELOW the sealed floor.
     *
     * The row is always written — the flag is how the owner sees who is
     * discounting. What law 4 locks is the PROMISE, not the record: a
     * below-floor offer is born pending and sends nothing until an admin
     * stamps `approved_at`.
     */
    belowFloor: boolean('below_floor').notNull().default(false),
    /** Why. Mandatory when below the floor, exactly as a discount's reason is. */
    belowFloorReason: text('below_floor_reason'),
    /** Until this is stamped: no Telegram text, no PDF, not the card's price, never payable. */
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedBy: uuid('approved_by').references(() => users.id),
    locale: text('locale').notNull(),
    /** Exactly what was sent, so «what did we tell them» is answerable. */
    text: text('text').notNull(),
    offeredBy: uuid('offered_by')
      .notNull()
      .references(() => users.id),
    offeredAt: timestamp('offered_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * The payout, and the whole pay-twice fence.
     *
     * One expense settles several offers — a seller is paid once a week, not
     * once per quote — so this is deliberately not unique. NULL means unpaid,
     * and `WHERE payout_expense_id IS NULL` is what the claim locks on.
     */
    payoutExpenseId: uuid('payout_expense_id').references((): AnyPgColumn => expenses.id),
    payoutAt: timestamp('payout_at', { withTimezone: true }),
    payoutBy: uuid('payout_by').references(() => users.id),
    /** The seller's credited USD, computed server-side — never typed. */
    payoutUsd: numeric('payout_usd', { precision: 14, scale: 2 }),
  },
  (t) => [
    check('calc_offers_entity_check', sql`${t.entityType} IN ('deal', 'lead')`),
    check('calc_offers_locale_check', sql`${t.locale} IN ('uz', 'ru', 'en')`),
    // Exactly one anchor: both = two floors for one promise, neither = a
    // promise measured against nothing.
    check('calc_offers_one_anchor_check', sql`(${t.versionId} IS NULL) <> (${t.requestId} IS NULL)`),
    check(
      'calc_offers_price_check',
      sql`${t.clientPriceUsd} > 0 AND ${t.clientPriceUsd} <> 'NaN'::numeric`,
    ),
    check(
      'calc_offers_below_floor_reason_check',
      sql`${t.belowFloorReason} IS NULL OR btrim(${t.belowFloorReason}) <> ''`,
    ),
    // A reason and an approval are facts ABOUT a below-floor price; on an
    // ordinary offer they would be noise every report has to explain away.
    check(
      'calc_offers_below_floor_only_check',
      sql`${t.belowFloor} OR (${t.belowFloorReason} IS NULL AND ${t.approvedAt} IS NULL)`,
    ),
    check(
      'calc_offers_approval_pair_check',
      sql`(${t.approvedAt} IS NULL) = (${t.approvedBy} IS NULL)`,
    ),
    check(
      'calc_offers_payout_amount_check',
      sql`${t.payoutUsd} IS NULL OR (${t.payoutUsd} > 0 AND ${t.payoutUsd} <> 'NaN'::numeric)`,
    ),
    // 0054's paired idiom: paid is all four columns, or none of them.
    check(
      'calc_offers_payout_pair_check',
      sql`(${t.payoutExpenseId} IS NULL) = (${t.payoutAt} IS NULL)
        AND (${t.payoutExpenseId} IS NULL) = (${t.payoutBy} IS NULL)
        AND (${t.payoutExpenseId} IS NULL) = (${t.payoutUsd} IS NULL)`,
    ),
    index('calc_offers_version_idx').on(t.versionId),
    index('calc_offers_entity_idx').on(t.entityType, t.entityId, t.offeredAt),
  ],
);

export const calcVersions = pgTable(
  'calc_versions',
  {
    id: id(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => calcRequests.id, { onDelete: 'cascade' }),
    versionNo: integer('version_no').notNull(),
    sealedAt: timestamp('sealed_at', { withTimezone: true }).notNull().defaultNow(),
    sealedBy: uuid('sealed_by')
      .notNull()
      .references(() => users.id),
    validUntil: timestamp('valid_until', { withTimezone: true }).notNull(),
    section: text('section').notNull(),
    weightKg: numeric('weight_kg', { precision: 12, scale: 3 }),
    volumeM3: numeric('volume_m3', { precision: 12, scale: 4 }),
    density: numeric('density', { precision: 12, scale: 4 }),
    customsUsd: numeric('customs_usd', { precision: 14, scale: 2 }).notNull().default('0'),
    freightUsd: numeric('freight_usd', { precision: 14, scale: 2 }).notNull().default('0'),
    extrasUsd: numeric('extras_usd', { precision: 14, scale: 2 }).notNull().default('0'),
    totalUsd: numeric('total_usd', { precision: 14, scale: 2 }).notNull(),
    perM3Usd: numeric('per_m3_usd', { precision: 14, scale: 2 }),
    perKgUsd: numeric('per_kg_usd', { precision: 14, scale: 4 }),
    freightZone: text('freight_zone'),
    freightBandMin: numeric('freight_band_min', { precision: 10, scale: 2 }),
    freightRate: numeric('freight_rate', { precision: 10, scale: 4 }),
    freightPerKg: boolean('freight_per_kg'),
    freightListUsd: numeric('freight_list_usd', { precision: 14, scale: 2 }),
    bandOverrideMin: numeric('band_override_min', { precision: 10, scale: 2 }),
    bandOverrideReason: text('band_override_reason'),
    discountUsd: numeric('discount_usd', { precision: 14, scale: 2 }).notNull().default('0'),
    discountReason: text('discount_reason'),
    /** How much of this was still the model's when it was sealed (phase E). */
    aiGroupsSealed: integer('ai_groups_sealed').notNull().default(0),
    lowConfidenceSealed: integer('low_confidence_sealed').notNull().default(0),
    /**
     * Phase E1's three counters, carried to the seal so the owner's list
     * survives the version. The `breakdown` snapshot cannot answer these
     * after the dictionaries have moved underneath it, which is the whole
     * reason they are columns and not a query.
     */
    warnedGroups: integer('warned_groups').notNull().default(0),
    /** Confirmed with LOW confidence, unedited, and no dictionary rate. */
    aiBlindGroups: integer('ai_blind_groups').notNull().default(0),
    /** The model's own duty rate survived to the seal. */
    aiRateTakenGroups: integer('ai_rate_taken_groups').notNull().default(0),
    breakdown: jsonb('breakdown').notNull().default({}),
  },
  (t) => [
    check(
      'calc_versions_section_check',
      sql`${t.section} IN ('yolkira', 'rastamojka', 'podklyuch')`,
    ),
    check('calc_versions_total_check', sql`${t.totalUsd} >= 0`),
    check(
      'calc_versions_e_counts_check',
      sql`${t.warnedGroups} >= 0 AND ${t.aiBlindGroups} >= 0 AND ${t.aiRateTakenGroups} >= 0`,
    ),
    check('calc_versions_discount_check', sql`${t.discountUsd} >= 0`),
    uniqueIndex('calc_versions_request_no_unique').on(t.requestId, t.versionNo),
    index('calc_versions_sealed_idx').on(t.sealedAt),
  ],
);

/**
 * ONE row per given price for the staff's price channel (0128, the owner's F).
 * The claim is the write: `dedupe_key` is CHECKed to be `seal:<version>` or
 * `answer:<request>`, so a retried hook, the drain's net, a double Готово and
 * two drains post once. `view` is the post's projection (calc/channel-post.ts
 * `ChannelPostView`) — it cannot hold a client, a floor breakdown or a note.
 */
export const priceChannelPosts = pgTable(
  'price_channel_posts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').notNull(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => calcRequests.id, { onDelete: 'cascade' }),
    versionId: uuid('version_id').references(() => calcVersions.id, { onDelete: 'cascade' }),
    dedupeKey: text('dedupe_key').notNull(),
    chatId: bigint('chat_id', { mode: 'bigint' }),
    status: text('status').notNull(),
    skipReason: text('skip_reason'),
    view: jsonb('view'),
    carrier: text('carrier'),
    messageId: integer('message_id'),
    replyToMessageId: integer('reply_to_message_id'),
    photoCount: smallint('photo_count').notNull().default(0),
    markedState: text('marked_state'),
    markedAt: timestamp('marked_at', { withTimezone: true }),
    markClaimedAt: timestamp('mark_claimed_at', { withTimezone: true }),
    markError: text('mark_error'),
    attempts: integer('attempts').notNull().default(0),
    notBefore: timestamp('not_before', { withTimezone: true }),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [
    unique('price_channel_posts_dedupe_unique').on(t.dedupeKey),
    check(
      'price_channel_posts_kind_check',
      sql`(${t.kind} = 'seal' AND ${t.versionId} IS NOT NULL AND ${t.dedupeKey} = 'seal:' || ${t.versionId}::text) OR (${t.kind} = 'answer' AND ${t.versionId} IS NULL AND ${t.dedupeKey} = 'answer:' || ${t.requestId}::text)`,
    ),
    check(
      'price_channel_posts_status_check',
      sql`${t.status} IN ('pending','sending','sent','failed','skipped')`,
    ),
    check(
      'price_channel_posts_skip_check',
      sql`(${t.status} = 'skipped') = (${t.skipReason} IS NOT NULL) AND (${t.skipReason} IS NULL OR ${t.skipReason} IN ('no_channel','discount','band_override','channel_changed','stale'))`,
    ),
    check(
      'price_channel_posts_sent_check',
      sql`${t.status} <> 'sent' OR (${t.messageId} IS NOT NULL AND ${t.carrier} IS NOT NULL AND ${t.view} IS NOT NULL AND ${t.chatId} IS NOT NULL)`,
    ),
    check('price_channel_posts_carrier_check', sql`${t.carrier} IS NULL OR ${t.carrier} IN ('text','caption')`),
    check(
      'price_channel_posts_mark_check',
      sql`${t.markedState} IS NULL OR ${t.markedState} IN ('open','sealed','answered','returned','unpriced')`,
    ),
    index('price_channel_posts_pending_idx')
      .on(t.createdAt)
      .where(sql`${t.status} IN ('pending','sending')`),
    index('price_channel_posts_unsettled_idx')
      .on(t.requestId)
      .where(sql`${t.status} = 'sent' AND (${t.markedState} IS NULL OR ${t.markedState} = 'open')`),
    index('price_channel_posts_request_idx').on(t.requestId, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Kontragentlar (round 39) — the OTHER side of the money.
//
// The ledger had one counterparty, the client. Everything else was a cost
// with no creditor: trucks taken on credit, customs paid out of another
// firm's account, Chinese warehouse rent and salaries settled through the
// transport company, and the two people who wire money into our bank account
// and collect cash from the till. All four are the same shape — an account
// per counterparty — so they are one table, not four features.
// ---------------------------------------------------------------------------

/** Editable by the owner, never a compiled list (his rule for every dictionary). */
export const partnerTypes = pgTable('partner_types', {
  id: id(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(100),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

export const partners = pgTable(
  'partners',
  {
    id: id(),
    name: text('name').notNull(),
    typeId: uuid('type_id')
      .notNull()
      .references(() => partnerTypes.id),
    /**
     * The client this counterparty IS, when they are the same person (owner:
     * «kontragent klient bolishi ham mumkun»). One card, two ledgers: cargo
     * money stays on the client side, service money lands here.
     */
    clientId: uuid('client_id').references(() => clients.id),
    /**
     * The staff member this account IS (0101, owner A1c): own-pocket spending
     * is our debt to them, an advance is theirs to us. Their /profile shows
     * it (A2a); nobody but the accountant and the admin sees it (M3a).
     */
    userId: uuid('user_id').references(() => users.id),
    phone: text('phone'),
    note: text('note'),
    active: boolean('active').notNull().default(true),
    /** Every debt is due this many days after it was written (0108). */
    payWithinDays: integer('pay_within_days'),
    /** What we let ourselves owe this firm, in dollars (0108). */
    debtLimitUsd: numeric('debt_limit_usd', { precision: 14, scale: 2 }),
    /** The due date the «N kun qoldi» / «muddati o'tdi» reminders went for. */
    dueSoonAlertedFor: date('due_soon_alerted_for'),
    overdueAlertedFor: date('overdue_alerted_for'),
    /** When the «80 % of the limit» reminder went; cleared below it. */
    limitAlertedAt: timestamp('limit_alerted_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Two accounts for one person would each show half the truth.
    uniqueIndex('partners_client_uniq').on(t.clientId).where(sql`${t.clientId} IS NOT NULL`),
    uniqueIndex('partners_user_uniq').on(t.userId).where(sql`${t.userId} IS NOT NULL`),
    index('partners_type_idx').on(t.typeId).where(sql`${t.active}`),
  ],
);

/**
 * The partner ledger. Balance = Σ(charge, receipt) − Σ(payment, offset) ± adjust,
 * in USD, frozen at entry exactly like the client ledger (#108).
 *
 * - `charge`  they billed us / we took the service    debt ↑, no cash
 * - `receipt` they put money into an account of OURS  debt ↑, cash ↑
 * - `payment` we settled from a cash box              debt ↓, cash ↓
 * - `offset`  a client paid them on our behalf        debt ↓, no cash
 * - `adjust`  correction or rate difference           either, no cash
 *
 * `receipt` is the leg the cash buyers need: som lands in the company account
 * and we owe them dollars until they collect it.
 */
export const partnerTransactions = pgTable(
  'partner_transactions',
  {
    id: id(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id),
    type: text('type').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: varchar('currency', { length: 3 })
      .notNull()
      .references(() => currencies.code),
    rateToUsd: numeric('rate_to_usd', { precision: 24, scale: 12 }).notNull(),
    amountUsd: numeric('amount_usd', { precision: 14, scale: 2 }).notNull(),
    txDate: date('tx_date').notNull(),
    accountId: uuid('account_id').references(() => moneyAccounts.id),
    /** A truck line points at the batch it carried. */
    batchId: uuid('batch_id').references(() => batches.id),
    costEntryId: uuid('cost_entry_id').references(() => costEntries.id),
    expenseId: uuid('expense_id').references(() => expenses.id),
    /** The client payment this offset pairs with. */
    clientTxId: uuid('client_tx_id').references(() => clientTransactions.id),
    /** A «kurs farqi» row (0103, Q14): the row that closed the cycle. */
    fxAnchorId: uuid('fx_anchor_id').references((): AnyPgColumn => partnerTransactions.id),
    /**
     * What a hand-typed `adjust` IS (0103, Q12's split): 'fx' reaches the
     * P&L's «Kurs farqi», 'correction' (a typo or an opening balance) does
     * not, NULL = nobody with the right to say has said yet.
     */
    adjustKind: text('adjust_kind'),
    note: text('note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'partner_tx_type_check',
      sql`${t.type} IN ('charge', 'receipt', 'payment', 'offset', 'adjust', 'fx_diff')`,
    ),
    check(
      'partner_tx_amount_check',
      sql`CASE WHEN ${t.type} = 'adjust' THEN ${t.amount} <> 0 WHEN ${t.type} = 'fx_diff' THEN ${t.amount} = 0 ELSE ${t.amount} > 0 END`,
    ),
    check(
      'partner_tx_fx_check',
      sql`(${t.type} = 'fx_diff') = (${t.fxAnchorId} IS NOT NULL) AND (${t.type} <> 'fx_diff' OR (${t.costEntryId} IS NULL AND ${t.expenseId} IS NULL AND ${t.clientTxId} IS NULL AND ${t.batchId} IS NULL AND ${t.amountUsd} <> 0 AND ${t.amountUsd} <> 'NaN'::numeric))`,
    ),
    check(
      'partner_tx_adjust_kind_check',
      sql`${t.adjustKind} IS NULL OR (${t.type} = 'adjust' AND ${t.adjustKind} IN ('fx', 'correction'))`,
    ),
    uniqueIndex('partner_tx_fx_anchor_uniq')
      .on(t.fxAnchorId, t.currency)
      .where(sql`${t.type} = 'fx_diff' AND ${t.voidedAt} IS NULL`),
    index('partner_tx_fx_anchor_idx')
      .on(t.fxAnchorId)
      .where(sql`${t.fxAnchorId} IS NOT NULL`),
    // Money that moved must name its cash box; money that did not must not.
    check(
      'partner_tx_account_check',
      sql`(${t.type} IN ('receipt', 'payment')) = (${t.accountId} IS NOT NULL)`,
    ),
    index('partner_tx_partner_idx').on(t.partnerId, t.txDate),
    index('partner_tx_batch_idx').on(t.batchId),
  ],
);

/**
 * Qo'ng'iroq yozg'ich (the calls round): a seller's phone, bound to their
 * USER — not to a trip, because a seller records for as long as they work
 * here. Token hashed; revocation keeps the hash so the phone hears 410, not
 * a 401 it would retry for ever (the driver app's lesson, #289).
 */
export const callRecorderDevices = pgTable(
  'call_recorder_devices',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    label: text('label'),
    pairCode: text('pair_code').unique(),
    tokenHash: text('token_hash').unique(),
    platform: text('platform').notNull().default('android'),
    pairedAt: timestamp('paired_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('call_recorder_devices_user_idx').on(t.userId)],
);

/**
 * One phone call that matched the client book. `client_id` NOT NULL is the
 * privacy rule as a constraint (the tg-import rule): a number the book does
 * not know is never stored, so a hodim's personal calls structurally cannot
 * be here. The audio arrives in a SECOND request when the phone's recorder
 * has closed the file — nullable, and a call never recorded stays a call.
 */
export const callLogs = pgTable(
  'call_logs',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** Nullable since 0063 — a call may belong to an open LEAD instead. */
    clientId: uuid('client_id').references(() => clients.id),
    /** The open lead whose phone matched (0063) — the owner's widened door. */
    leadId: uuid('lead_id').references(() => leads.id),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => callRecorderDevices.id),
    direction: text('direction').notNull(),
    phone: text('phone').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    durationSec: integer('duration_sec').notNull().default(0),
    attachmentId: uuid('attachment_id').references(() => attachments.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('call_logs_direction_check', sql`${t.direction} IN ('in', 'out')`),
    // Every stored call names its owner — the privacy rule structurally:
    // a number on neither the client book nor an open lead is never stored.
    check('call_logs_owner_check', sql`${t.clientId} IS NOT NULL OR ${t.leadId} IS NOT NULL`),
    // The phone re-sends its recent log every cycle (a missed upload heals
    // that way), so the same call arriving twice must be a no-op — keyed by
    // USER, not device (0061): a device is a pairing, and revoke + re-pair
    // re-reported a whole day under the new id on production's first day.
    unique('call_logs_dedup').on(t.userId, t.phone, t.startedAt),
    index('call_logs_client_idx').on(t.clientId, t.startedAt),
    index('call_logs_user_idx').on(t.userId, t.startedAt),
  ],
);

/**
 * A quarterly customs-declaration dump, as uploaded (docs/VED-IMPORT-AI.md).
 *
 * The owner receives one every three months and wants the VED's baza filled
 * from it. Imports ACCUMULATE — his answer: a new quarter never deletes the
 * old one, suggestions read the newest READY batch, and the previous quarter
 * stays readable for «bu kod avvalgi chorakda qancha edi».
 */
export const customsImportBatches = pgTable(
  'customs_import_batches',
  {
    id: id(),
    fileName: text('file_name').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
    /** 'processing' until the background job finishes; a failure keeps its
     * reason on the row, because the uploader is not watching a log. */
    status: text('status').notNull().default('processing'),
    rowCount: integer('row_count').notNull().default(0),
    /** Rows the parser refused: an unmapped unit, a bad code, no price. */
    skippedRows: integer('skipped_rows').notNull().default(0),
    periodFrom: date('period_from'),
    periodTo: date('period_to'),
    error: text('error'),
    /** When the parse last said it was alive (0095).
     *
     * A job that throws is retried and then forgotten by pg-boss; a process
     * killed mid-parse never reaches a catch at all. Without this column a
     * batch in either state is indistinguishable from one still reading a
     * large file, so «processing» meant nothing and the row could never be
     * cleared. NULL on batches uploaded before 0095 — the sweep reads
     * `uploaded_at` for those. */
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'customs_import_batches_status_check',
      sql`${t.status} IN ('processing', 'ready', 'failed')`,
    ),
    index('customs_import_batches_processing_idx')
      .on(t.heartbeatAt)
      .where(sql`${t.status} = 'processing'`),
  ],
);

/** One declared goods line: this code, this name, at this price per unit. */
export const customsImportRows = pgTable(
  'customs_import_rows',
  {
    id: bigint('id', { mode: 'bigint' }).generatedAlwaysAsIdentity().primaryKey(),
    batchId: uuid('batch_id')
      .notNull()
      .references((): AnyPgColumn => customsImportBatches.id, { onDelete: 'cascade' }),
    tnvedCode: text('tnved_code').notNull(),
    name: text('name').notNull(),
    /** Lowercased, «1. » prefix stripped, whitespace collapsed — what the
     * trigram similarity measures. Stored, because computing it per query
     * over half a million rows is the same work done a thousand times. */
    nameNorm: text('name_norm').notNull(),
    unit: text('unit').notNull(),
    pricePerUnitUsd: numeric('price_per_unit_usd', { precision: 14, scale: 4 }).notNull(),
    /** The owner's own rule for piece goods: «donada hisoblanadgan
     * tovarlarda har bir tovarni ogirligiga qaraymiz». */
    weightPerUnitKg: numeric('weight_per_unit_kg', { precision: 12, scale: 4 }),
    nettoKg: numeric('netto_kg', { precision: 14, scale: 3 }),
    customsValueUsd: numeric('customs_value_usd', { precision: 14, scale: 2 }),
    declaredAt: date('declared_at'),
    sender: text('sender'),
    originCountry: text('origin_country'),
    /** «БЮД раками» and «№ Товара» (0175): together, one good of one declaration. */
    declarationNo: text('declaration_no'),
    itemNo: text('item_no'),
  },
  (t) => [
    index('customs_import_rows_batch_idx').on(t.batchId),
    index('customs_import_rows_code_idx').on(t.batchId, t.tnvedCode),
    check('customs_import_rows_unit_check', sql`${t.unit} IN ('kg', 'dona', 'm3', 'm2', 'juft', 'litr')`),
    check(
      'customs_import_rows_price_check',
      sql`${t.pricePerUnitUsd} > 0 AND ${t.pricePerUnitUsd} <> 'NaN'::numeric`,
    ),
    check(
      'customs_import_rows_weight_check',
      sql`${t.weightPerUnitKg} IS NULL OR (${t.weightPerUnitKg} > 0 AND ${t.weightPerUnitKg} <> 'NaN'::numeric)`,
    ),
    // The trigram index is created in SQL (0094): drizzle has no gin_trgm_ops
    // expression, and the suggestion query is the only reader.
  ],
);

/**
 * A truck's invoice as a person edited it (0175, docs/FURA-INVOYSI.md). No
 * row = the paper is what the system counts. Nothing outside the invoice
 * reads these: the warehouse, the client's bill and the landed cost keep the
 * real cargo.
 */
export const batchInvoices = pgTable('batch_invoices', {
  batchId: uuid('batch_id')
    .primaryKey()
    .references(() => batches.id, { onDelete: 'cascade' }),
  /** The compare-and-set clock: a save carries the rev it was drawn at. */
  rev: integer('rev').notNull().default(1),
  createdBy: uuid('created_by').references(() => users.id),
  updatedBy: uuid('updated_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const batchInvoiceLines = pgTable(
  'batch_invoice_lines',
  {
    id: uuid('id').primaryKey(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batchInvoices.batchId, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    name: text('name').notNull(),
    code: text('code').notNull().default(''),
    unit: text('unit').notNull(),
    quantity: numeric('quantity', { precision: 14, scale: 3 }).notNull(),
    places: integer('places'),
    /** «в составе места»: the good rides inside another row's places. */
    placesPart: boolean('places_part').notNull().default(false),
    nettoKg: numeric('netto_kg', { precision: 12, scale: 3 }).notNull(),
    bruttoKg: numeric('brutto_kg', { precision: 12, scale: 3 }).notNull(),
    /** The REAL price a person typed; NULL = unknown, the cell stays empty. */
    price: numeric('price', { precision: 14, scale: 4 }),
    estimate: text('estimate'),
    taxRefund: boolean('tax_refund').notNull().default(false),
    marks: jsonb('marks').$type<{ text: string; red: boolean }[]>().notNull(),
    members: jsonb('members')
      .$type<{ key: string; label: string; unit: 'шт' | 'кг'; kgTenths: number; pieces: number | null; places: number | 'part' | null }[]>()
      .notNull(),
    refDeclaration: text('ref_declaration'),
    refItem: text('ref_item'),
    refDeclaredAt: date('ref_declared_at'),
    refName: text('ref_name'),
    refUnit: text('ref_unit'),
    refPriceUsd: numeric('ref_price_usd', { precision: 14, scale: 4 }),
  },
  (t) => [index('batch_invoice_lines_batch_idx').on(t.batchId, t.seq)],
);

/** A tarkib good's own picture (0175), by the good's `nameKey` — the lines themselves are re-inserted at every save. */
export const lotGoodPhotos = pgTable(
  'lot_good_photos',
  {
    lotId: uuid('lot_id')
      .notNull()
      .references(() => receiptLots.id, { onDelete: 'cascade' }),
    nameKey: text('name_key').notNull(),
    attachmentId: uuid('attachment_id')
      .notNull()
      .references(() => attachments.id, { onDelete: 'cascade' }),
    setBy: uuid('set_by').references(() => users.id),
    setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.lotId, t.nameKey] })],
);

/**
 * What an AI-VED pass cost, per model call (0096).
 *
 * Deliberately NOT `ai_questions`: that table is the assistant's audit AND
 * its atomic per-person daily cap, keyed on a `user_id` that is NOT NULL —
 * and this pass runs as NOBODY, a background job on a request. Here the row
 * is a BILL LINE: which request, which staff member asked for it (nullable —
 * a card-form landing has one, a sweep may not), which half of the pass, and
 * the tokens. The daily budget reads `count(*)` over the day, which is a
 * soft budget and not a claim: one worker drains this queue, so two passes
 * cannot race past the cap the way ten people asking the assistant can.
 */
export const aiCalcPasses = pgTable(
  'ai_calc_passes',
  {
    id: id(),
    /** NULL only for kind 'similar' (0119): «Oldingi narx» asks about a LOT. */
    requestId: uuid('request_id').references(() => calcRequests.id, { onDelete: 'cascade' }),
    staffId: uuid('staff_id').references(() => users.id),
    /**
     * 'intake' | 'grouping' | 'pick' | 'invoice' | 'similar' — and, since 0144,
     * the two PRESSED kinds 'tnved' (the Bojxona 🤖) and 'tarkib' (a tarkib read
     * from the client's file), which stand on a lot and no request.
     *
     * Their four columns — `lot_id`, `batch_id`, `outcome`, `cost_usd` —
     * exist in the table and are NOT declared here, on purpose: `recordAiPass`
     * inserts through this object and swallows its own failure, so a declared
     * column would be named by every calc bill and lose them all, silently,
     * on a server one migration behind (#472). `wms/calc/ai-press.ts` reads
     * and writes them in SQL; tests/unit/ai-press.test.ts keeps it so.
     */
    kind: text('kind').notNull(),
    /**
     * A collection's model reading is billed when the model answers, before
     * any request exists (0139): the collection's note anchors it, and the
     * landing fills `request_id` (`attachIntakePasses`). 'intake' only.
     */
    intakeNoteId: uuid('intake_note_id'),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('ai_calc_passes_day_idx').on(t.createdAt),
    index('ai_calc_passes_kind_day_idx').on(t.kind, t.createdAt),
    index('ai_calc_passes_intake_note_idx')
      .on(t.intakeNoteId)
      .where(sql`${t.intakeNoteId} IS NOT NULL`),
    check(
      'ai_calc_passes_kind_check',
      sql`${t.kind} IN ('intake', 'grouping', 'pick', 'invoice', 'similar', 'tnved', 'tarkib', 'tarkib_zh')`,
    ),
    // One anchor per kind (0119's two rules, 0139's third: an intake reading
    // may stand on its note alone until the landing; 0144's two pressed kinds
    // stand on a lot). Safe beside the FK: CASCADE, not SET NULL (#809).
    // `lot_id` is written raw — the column is SQL-only (see `kind` above).
    check(
      'ai_calc_passes_anchor_check',
      sql`CASE ${t.kind}
        WHEN 'similar' THEN ${t.requestId} IS NULL AND ${t.intakeNoteId} IS NULL
        WHEN 'tarkib_zh' THEN ${t.requestId} IS NULL AND ${t.intakeNoteId} IS NULL
        WHEN 'intake' THEN ${t.requestId} IS NOT NULL OR ${t.intakeNoteId} IS NOT NULL
        WHEN 'tnved' THEN "lot_id" IS NOT NULL AND ${t.requestId} IS NULL AND ${t.intakeNoteId} IS NULL
        WHEN 'tarkib' THEN "lot_id" IS NOT NULL AND ${t.requestId} IS NULL AND ${t.intakeNoteId} IS NULL
        ELSE ${t.requestId} IS NOT NULL AND ${t.intakeNoteId} IS NULL
      END`,
    ),
    check('ai_calc_passes_outcome_check', sql`"outcome" IS NULL OR "outcome" IN ('reserved', 'ok', 'failed', 'no_answer')`),
    check(
      'ai_calc_passes_tokens_check',
      sql`${t.inputTokens} >= 0 AND ${t.outputTokens} >= 0`,
    ),
  ],
);

/**
 * What a seller added to a landed request, and what became of it (0139, his
 * 1.9 a): written into the rows ('applied'), handed to the VED ('to_ved'),
 * stored until the running machine pass ends ('waiting'), or only filed on the
 * card ('noted'). The note id is the once-key, inserted in the save's own
 * transaction — a redelivered or repeated «✅ Qo‘shish» finds it and redoes
 * only what is missing (the words, the ping). The submission is kept so a
 * 'waiting' row can be written later by the job alone, and the chat so its
 * words reach the seller. `staff_id` SET NULL sits beside no CHECK that spans
 * it (#809).
 */
export const calcAmendments = pgTable(
  'calc_amendments',
  {
    id: uuid('id').primaryKey(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => calcRequests.id, { onDelete: 'cascade' }),
    noteId: uuid('note_id').notNull(),
    staffId: uuid('staff_id').references(() => users.id, { onDelete: 'set null' }),
    chatId: bigint('chat_id', { mode: 'bigint' }).notNull(),
    /** 'waiting' | 'applied' | 'to_ved' | 'noted'. */
    outcome: text('outcome').notNull(),
    /** The revision the applied write left — set exactly when 'applied'. */
    rev: integer('rev'),
    submission: jsonb('submission').notNull(),
    change: jsonb('change').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the seller was told the CURRENT outcome (NULL again when a 'waiting' row moves on). */
    outcomeSentAt: timestamp('outcome_sent_at', { withTimezone: true }),
    /** When the thread message's ping finished (the message itself is in the save's transaction). */
    announcedAt: timestamp('announced_at', { withTimezone: true }),
  },
  (t) => [
    unique('calc_amendments_note_unique').on(t.noteId),
    check(
      'calc_amendments_outcome_check',
      sql`${t.outcome} IN ('waiting', 'applied', 'to_ved', 'noted')`,
    ),
    check('calc_amendments_rev_check', sql`(${t.outcome} = 'applied') = (${t.rev} IS NOT NULL)`),
    check('calc_amendments_change_check', sql`jsonb_typeof(${t.change}) = 'object'`),
    check('calc_amendments_submission_check', sql`jsonb_typeof(${t.submission}) = 'object'`),
    index('calc_amendments_request_idx').on(t.requestId, t.createdAt),
    // P6's refusal asks «an applied addition after the revision the VED saw», on every door press.
    index('calc_amendments_applied_idx')
      .on(t.requestId, t.rev)
      .where(sql`${t.outcome} = 'applied'`),
    // The settle and the sweep look for what waits.
    index('calc_amendments_waiting_idx')
      .on(t.requestId)
      .where(sql`${t.outcome} = 'waiting'`),
  ],
);

/**
 * «Oldingi narx»'s AI fallback (0119): which REAL past lots the model named
 * for a lot the free search found nothing for. Ids only — the price of every
 * picked lot is read from the ledger at render, never stored beside it.
 */
export const lotSimilarPicks = pgTable('lot_similar_picks', {
  lotId: uuid('lot_id')
    .primaryKey()
    .references(() => receiptLots.id, { onDelete: 'cascade' }),
  pickedLotIds: uuid('picked_lot_ids').array().notNull(),
  reasons: jsonb('reasons').notNull().default([]),
  /** The model that answered — or `'pending'` while the call is out: the route's claim on the lot. */
  model: text('model').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// «Zavod reysi» — a truck we hire collects cargo from factories (0100)
// ---------------------------------------------------------------------------

/**
 * The factory directory (owner's B6: «zavotlar adresi tel nomeri tovar nomi
 * keyinchalik tovar kk bo'lganda aloqaga chiqgani»). The map point is a
 * geocoder's SUGGESTION until a person confirms it — `geo_confirmed_at`.
 */
export const factories = pgTable(
  'factories',
  {
    id: id(),
    name: text('name').notNull(),
    /** The Chinese address, as the factory writes it. */
    address: text('address'),
    phone: text('phone'),
    wechat: text('wechat'),
    /** What we buy there — the directory's «tovar nomi». */
    goodsNote: text('goods_note'),
    note: text('note'),
    lat: numeric('lat', { precision: 9, scale: 6 }),
    lon: numeric('lon', { precision: 9, scale: 6 }),
    geoSource: text('geo_source'),
    /** The provider's own precision word (Amap's level, OSM's type). */
    geoPrecision: text('geo_precision'),
    /** What the provider understood the address to be. */
    geoLabel: text('geo_label'),
    geoConfirmedAt: timestamp('geo_confirmed_at', { withTimezone: true }),
    geoConfirmedBy: uuid('geo_confirmed_by').references(() => users.id),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('factories_lat_check', sql`${t.lat} IS NULL OR ${t.lat} BETWEEN -90 AND 90`),
    check('factories_lon_check', sql`${t.lon} IS NULL OR ${t.lon} BETWEEN -180 AND 180`),
    check('factories_point_pair_check', sql`(${t.lat} IS NULL) = (${t.lon} IS NULL)`),
    check(
      'factories_geo_source_check',
      sql`${t.geoSource} IS NULL OR ${t.geoSource} IN ('amap', 'osm', 'manual')`,
    ),
  ],
);

/** The truck (B1: the logist who hired it enters it). */
export const pickups = pgTable(
  'pickups',
  {
    id: id(),
    code: text('code').notNull().unique(),
    destWarehouseId: uuid('dest_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    vehiclePlate: text('vehicle_plate'),
    driverName: text('driver_name'),
    driverPhone: text('driver_phone'),
    plannedOn: date('planned_on'),
    status: text('status').notNull().default('planned'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    arrivedAt: timestamp('arrived_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    note: text('note'),
    /**
     * The trip is finished (0133, his 1a/2a): by itself when every line is
     * answered by a live prixod (`auto`, no reason), or by the logist with a
     * reason (`manual`). Terminal — nothing reopens a closed trip.
     */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by').references(() => users.id),
    closeKind: text('close_kind'),
    closeReason: text('close_reason'),
    /** «Xarajat yo'q» (0133, his 5a): the truck was paid somewhere else. */
    noCostAt: timestamp('no_cost_at', { withTimezone: true }),
    noCostBy: uuid('no_cost_by').references(() => users.id),
    noCostReason: text('no_cost_reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'pickups_status_check',
      sql`${t.status} IN ('planned', 'on_road', 'arrived', 'closed', 'cancelled')`,
    ),
    check(
      'pickups_closed_check',
      sql`(${t.status} = 'closed') = (${t.closedAt} IS NOT NULL) AND (${t.closedAt} IS NULL) = (${t.closeKind} IS NULL) AND (${t.closeKind} IS NULL OR ${t.closeKind} IN ('auto', 'manual')) AND (${t.closeKind} IS DISTINCT FROM 'manual' OR char_length(btrim(${t.closeReason})) BETWEEN 3 AND 500) AND (${t.closeKind} IS DISTINCT FROM 'auto' OR ${t.closeReason} IS NULL)`,
    ),
    check(
      'pickups_no_cost_check',
      sql`(${t.noCostAt} IS NULL) = (${t.noCostReason} IS NULL) AND (${t.noCostReason} IS NULL OR char_length(btrim(${t.noCostReason})) BETWEEN 3 AND 500)`,
    ),
  ],
);

/**
 * A factory on the truck's way (B3: two or three sometimes). The road on from
 * here is stored once, with `legKey` naming the endpoints it was fetched for.
 */
export const pickupStops = pgTable(
  'pickup_stops',
  {
    id: id(),
    pickupId: uuid('pickup_id')
      .notNull()
      .references(() => pickups.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    factoryId: uuid('factory_id')
      .notNull()
      .references(() => factories.id),
    /** The «Olindi» press — when the truck LEFT this factory with the cargo. */
    collectedAt: timestamp('collected_at', { withTimezone: true }),
    collectedBy: uuid('collected_by').references(() => users.id),
    stampNote: text('stamp_note'),
    /** [lng, lat] pairs, from this stop to the next (or to the warehouse). */
    legPoints: jsonb('leg_points').$type<[number, number][]>(),
    legHours: numeric('leg_hours', { precision: 8, scale: 2 }),
    legSource: text('leg_source'),
    legKey: text('leg_key'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('pickup_stops_seq_unique').on(t.pickupId, t.seq),
    check(
      'pickup_stops_leg_hours_check',
      sql`${t.legHours} IS NULL OR (${t.legHours} > 0 AND ${t.legHours} <> 'NaN'::numeric)`,
    ),
    check(
      'pickup_stops_leg_source_check',
      sql`${t.legSource} IS NULL OR ${t.legSource} IN ('osrm', 'line')`,
    ),
  ],
);

/** What the truck collects at a stop, per client or marking (B1/B2). */
export const pickupLines = pgTable(
  'pickup_lines',
  {
    id: id(),
    stopId: uuid('stop_id')
      .notNull()
      .references(() => pickupStops.id, { onDelete: 'cascade' }),
    clientId: uuid('client_id').references(() => clients.id),
    marking: text('marking'),
    goods: text('goods').notNull(),
    /** The factory's count — exact, B2. */
    factoryBoxes: integer('factory_boxes').notNull(),
    /** The driver's recount at the factory, when he gave one. */
    driverBoxes: integer('driver_boxes'),
    volumeM3: numeric('volume_m3', { precision: 12, scale: 4 }),
    weightKg: numeric('weight_kg', { precision: 12, scale: 3 }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('pickup_lines_stop_idx').on(t.stopId),
    check(
      'pickup_lines_owner_check',
      sql`${t.clientId} IS NOT NULL OR (${t.marking} IS NOT NULL AND ${t.marking} <> '')`,
    ),
    check(
      'pickup_lines_boxes_check',
      sql`${t.factoryBoxes} > 0 AND (${t.driverBoxes} IS NULL OR ${t.driverBoxes} > 0)`,
    ),
    check(
      'pickup_lines_measure_check',
      sql`(${t.volumeM3} IS NULL OR (${t.volumeM3} > 0 AND ${t.volumeM3} <> 'NaN'::numeric)) AND (${t.weightKg} IS NULL OR (${t.weightKg} > 0 AND ${t.weightKg} <> 'NaN'::numeric))`,
    ),
  ],
);

/**
 * Which pickup lines a prixod ANSWERS (0133) — written once, by the door that
 * links the prixod to its stop, and never recomputed from the owner's text
 * (a claimed marking or a client correction must not make a received line
 * «unreceived» again). A line is answered while one of its prixods is LIVE.
 */
export const pickupLineReceipts = pgTable(
  'pickup_line_receipts',
  {
    lineId: uuid('line_id')
      .notNull()
      .references(() => pickupLines.id, { onDelete: 'cascade' }),
    receiptId: uuid('receipt_id')
      .notNull()
      .references((): AnyPgColumn => receipts.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.lineId, t.receiptId] }),
    index('pickup_line_receipts_receipt_idx').on(t.receiptId),
  ],
);

/**
 * «Olib ketilmagan yuk» — which waiting episodes the morning sweep has already
 * announced (0116, the owner's 3a). One row per (client, warehouse, LEVEL) —
 * level 1 the warn threshold, 2 the alarm — never per day count, so moving a
 * threshold does not re-announce everybody. Re-won by the UPSERT when the
 * waiting set's clock (`clock_from`) moved past the last announcement
 * (`issue/waiting-alerts.ts`). Nothing prunes it: deleting a row re-arms it.
 */
export const cargoWaitAlerts = pgTable(
  'cargo_wait_alerts',
  {
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    level: integer('level').notNull(),
    clockFrom: timestamp('clock_from', { withTimezone: true }).notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.clientId, t.warehouseId, t.level] }),
    check('cargo_wait_alerts_level_check', sql`${t.level} IN (1, 2)`),
  ],
);

/**
 * The owner's KPI table (0117, answers 3a/4a): $ per m³ by the month's m³ tier
 * × the month's average-density band, one row per cell, VERSIONED by the month
 * it starts to apply and never read before its first version (no earliest-row
 * fallback). NULL max = the open top. The engine is wms/staff/kpi-engine.ts.
 */
export const kpiRates = pgTable(
  'kpi_rates',
  {
    id: id(),
    effectiveMonth: date('effective_month').notNull(),
    maxM3: numeric('max_m3', { precision: 10, scale: 3 }),
    maxDensity: integer('max_density'),
    rateUsd: numeric('rate_usd', { precision: 8, scale: 2 }).notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('kpi_rates_month_check', sql`${t.effectiveMonth} = date_trunc('month', ${t.effectiveMonth})::date`),
    check('kpi_rates_max_m3_check', sql`${t.maxM3} IS NULL OR (${t.maxM3} > 0 AND ${t.maxM3} <> 'NaN'::numeric)`),
    check('kpi_rates_max_density_check', sql`${t.maxDensity} IS NULL OR ${t.maxDensity} > 0`),
    check('kpi_rates_rate_check', sql`${t.rateUsd} >= 0 AND ${t.rateUsd} <> 'NaN'::numeric`),
    uniqueIndex('kpi_rates_cell').on(t.effectiveMonth, sql`coalesce(${t.maxM3}, -1)`, sql`coalesce(${t.maxDensity}, -1)`),
  ],
);

/**
 * A KPI payout (0117): the expense that moved the money plus a snapshot of
 * what it paid for. LIVE while its expense is (every reader joins `expenses`
 * with `voided_at IS NULL`), so voiding the expense re-opens the money by
 * derivation — no hook. Netted per seller over every closed month.
 */
export const kpiPayouts = pgTable(
  'kpi_payouts',
  {
    id: id(),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => users.id),
    expenseId: uuid('expense_id')
      .notNull()
      .unique()
      .references(() => expenses.id),
    amountUsd: numeric('amount_usd', { precision: 14, scale: 2 }).notNull(),
    throughMonth: date('through_month').notNull(),
    earnedPaidUsd: numeric('earned_paid_usd', { precision: 14, scale: 2 }).notNull(),
    paidBeforeUsd: numeric('paid_before_usd', { precision: 14, scale: 2 }).notNull(),
    /** [{month,m3,kg,density,tierMaxM3,bandMaxDensity,rate,paidM3,earnedPaidUsd}] */
    breakdown: jsonb('breakdown').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('kpi_payouts_amount_check', sql`${t.amountUsd} > 0 AND ${t.amountUsd} <> 'NaN'::numeric`),
    check('kpi_payouts_month_check', sql`${t.throughMonth} = date_trunc('month', ${t.throughMonth})::date`),
    check('kpi_payouts_earned_check', sql`${t.earnedPaidUsd} <> 'NaN'::numeric`),
    check('kpi_payouts_before_check', sql`${t.paidBeforeUsd} <> 'NaN'::numeric`),
    index('kpi_payouts_seller_idx').on(t.sellerId),
  ],
);

/**
 * «Tax refund» (0153, the owner's 1b — the whole PRIXOD): a row = this prixod's
 * export goes back for its tax; no row = it does not. A SIDE table (#1381) —
 * named only by its own readers, every one behind `taxRefundReady()`
 * (wms/receipts/taxrefund-ready.ts). One writer: wms/receipts/tax-refund.ts.
 */
export const receiptTaxRefund = pgTable('receipt_tax_refund', {
  receiptId: uuid('receipt_id')
    .primaryKey()
    .references(() => receipts.id, { onDelete: 'cascade' }),
  setBy: uuid('set_by').references(() => users.id, { onDelete: 'set null' }),
  setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * What the CLIENT said about a prixod in Telegram or the cabinet (0183): a proposal, settled when a colleague answers
 * the question itself. One writer, wms/receipts/client-side.ts; read behind its own probe.
 */
export const receiptClientSays = pgTable('receipt_client_says', {
  receiptId: uuid('receipt_id')
    .primaryKey()
    .references(() => receipts.id, { onDelete: 'cascade' }),
  clientId: uuid('client_id')
    .notNull()
    .references(() => clients.id, { onDelete: 'cascade' }),
  customs: text('customs').$type<'ours' | 'client'>().notNull(),
  chatId: bigint('chat_id', { mode: 'bigint' }).notNull(),
  saidAt: timestamp('said_at', { withTimezone: true }).notNull().defaultNow(),
  settledAt: timestamp('settled_at', { withTimezone: true }),
});

/**
 * «Prixod savollari» (0180, docs/PRIXOD-TARTIBI.md) — what was answered, minus the two answers that already have a table
 * (`receipt_tax_refund`, `receipt_client_invoice`). SIDE table (#1381), read behind `questionsReady()`; one writer,
 * wms/receipts/questions.ts.
 */
export const receiptQuestions = pgTable('receipt_questions', {
  receiptId: uuid('receipt_id')
    .primaryKey()
    .references(() => receipts.id, { onDelete: 'cascade' }),
  goods: text('goods'),
  customsOurs: boolean('customs_ours').notNull().default(false),
  taxNo: boolean('tax_no').notNull().default(false),
  /** NULL = not asked, [] = none of them. */
  special: text('special').array(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  completedBy: uuid('completed_by').references(() => users.id, { onDelete: 'set null' }),
  returnedAt: timestamp('returned_at', { withTimezone: true }),
  returnedBy: uuid('returned_by').references(() => users.id, { onDelete: 'set null' }),
  returnReason: text('return_reason'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
});

/** One client, one VED (0180). One writer: wms/receipts/client-ved.ts. */
export const clientVeds = pgTable(
  'client_veds',
  {
    clientId: uuid('client_id')
      .primaryKey()
      .references(() => clients.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'set null' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('client_veds_user_idx').on(t.userId)],
);

/** «Ishda yo'q» (0180): the row stands until somebody takes it off. */
export const staffAway = pgTable('staff_away', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  setBy: uuid('set_by').references(() => users.id, { onDelete: 'set null' }),
  setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
});

/** The outside agents who do the refunds (0169). No login; hidden, never deleted. */
export const taxRefundAgents = pgTable('tax_refund_agents', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * How far one tax-refund prixod's refund has gone (0169): the factory whose
 * WeChat group it is agreed in, the agent, the stage. No row = no group yet.
 * A side table (#1381) behind `taxRefundTracksReady()`; one writer,
 * wms/receipts/tax-refund-track.ts.
 */
export const taxRefundTracks = pgTable('tax_refund_tracks', {
  receiptId: uuid('receipt_id')
    .primaryKey()
    .references(() => receipts.id, { onDelete: 'cascade' }),
  factoryId: uuid('factory_id')
    .notNull()
    .references(() => factories.id),
  agentId: uuid('agent_id').references(() => taxRefundAgents.id),
  stage: text('stage').notNull(),
  reason: text('reason'),
  stageBy: uuid('stage_by').references(() => users.id, { onDelete: 'set null' }),
  stageAt: timestamp('stage_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * «Invoysni mijozning o'zi beradi» (0155, the owner's item 8 of 2026-12-22): a
 * row = this prixod's client clears it himself, on his own invoice, so its
 * goods are not on ours. The tax-refund mark's own shape (#1381): a side
 * table, read only behind `clientInvoiceReady()`, one writer
 * (wms/receipts/client-invoice.ts). The files hang on the prixod as
 * attachments of type 'client_invoice'.
 */
export const receiptClientInvoice = pgTable('receipt_client_invoice', {
  receiptId: uuid('receipt_id')
    .primaryKey()
    .references(() => receipts.id, { onDelete: 'cascade' }),
  setBy: uuid('set_by').references(() => users.id, { onDelete: 'set null' }),
  setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One client's invoice for several prixods (0172, the owner, 2026-12-26): a row = this prixod is on the invoice that
 * stands on `invoiceReceiptId`. Read only behind `clientInvoiceRefsReady()`, one writer
 * (wms/receipts/client-invoice-refs.ts), and never followed twice: the prixod named here holds its own.
 */
export const receiptClientInvoiceRefs = pgTable(
  'receipt_client_invoice_refs',
  {
    receiptId: uuid('receipt_id')
      .primaryKey()
      .references(() => receipts.id, { onDelete: 'cascade' }),
    invoiceReceiptId: uuid('invoice_receipt_id')
      .notNull()
      .references(() => receipts.id, { onDelete: 'cascade' }),
    setBy: uuid('set_by').references(() => users.id, { onDelete: 'set null' }),
    setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('receipt_client_invoice_refs_invoice_idx').on(t.invoiceReceiptId)],
);

/**
 * What a China-leaving truck has already ANNOUNCED about a tax-refund prixod on
 * it (0153, docs/TAX-REFUND-BITIMSIZ.md §J6): 'loading' = the sweep's heads-up,
 * 'departed' = the one message at «Jo‘natish». Claimed before the message
 * leaves (#599); nothing prunes it — deleting a row re-arms it.
 */
export const taxRefundAlerts = pgTable(
  'tax_refund_alerts',
  {
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id, { onDelete: 'cascade' }),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => receipts.id, { onDelete: 'cascade' }),
    stage: text('stage').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'tax_refund_alerts_pk', columns: [t.batchId, t.receiptId, t.stage] }),
    check('tax_refund_alerts_stage_check', sql`${t.stage} IN ('loading', 'departed')`),
  ],
);

/**
 * The prixod a calculation request was SENT FROM («🧮 Hisoblatishga yuborish»,
 * 0153 §J9) — written inside `openCalcRequest`'s own transaction. Read by the
 * seal's link back (`stampSentFromTx`, §J10), the bitimsiz sentence's `ok`
 * (iii) and the VED's job head.
 */
export const calcRequestReceipts = pgTable(
  'calc_request_receipts',
  {
    requestId: uuid('request_id')
      .notNull()
      .references(() => calcRequests.id, { onDelete: 'cascade' }),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => receipts.id, { onDelete: 'cascade' }),
    sentBy: uuid('sent_by').references(() => users.id, { onDelete: 'set null' }),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'calc_request_receipts_pk', columns: [t.requestId, t.receiptId] }),
    index('calc_request_receipts_receipt_idx').on(t.receiptId),
  ],
);

/** The morning «Bitimsiz / hisobsiz yuk» message (0153, his 12a): one per seller per Tashkent day. */
export const cargoCalcAlerts = pgTable(
  'cargo_calc_alerts',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    count: integer('count').notNull(),
  },
  (t) => [
    primaryKey({ name: 'cargo_calc_alerts_pk', columns: [t.userId, t.day] }),
    check('cargo_calc_alerts_count_check', sql`${t.count} >= 0`),
  ],
);

/** Which goods need a paper to leave China or enter Uzbekistan (0176, docs/TOVAR-HUJJATLARI.md). */
export const tnvedDocRules = pgTable(
  'tnved_doc_rules',
  {
    id: id(),
    seedKey: text('seed_key').unique(),
    direction: text('direction').notNull(),
    kind: text('kind').notNull(),
    codeFrom: text('code_from').notNull(),
    codeTo: text('code_to').notNull(),
    /** Only some goods under the code; `condition` says which. */
    partial: boolean('partial').notNull().default(false),
    goods: text('goods'),
    condition: text('condition'),
    act: text('act').notNull(),
    actUrl: text('act_url'),
    actNote: text('act_note'),
    codeSource: text('code_source').notNull().default('act'),
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    active: boolean('active').notNull().default(true),
    checkedBy: uuid('checked_by').references(() => users.id),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    enteredBy: uuid('entered_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('tnved_doc_rules_dir_check', sql`${t.direction} IN ('cn_export', 'uz_import')`),
    check('tnved_doc_rules_code_check', sql`${t.codeFrom} ~ '^[0-9]{10}$' AND ${t.codeTo} ~ '^[0-9]{10}$' AND ${t.codeFrom} <= ${t.codeTo}`),
    check('tnved_doc_rules_source_check', sql`${t.codeSource} IN ('act', 'old', 'ours')`),
    check('tnved_doc_rules_dates_check', sql`${t.validFrom} IS NULL OR ${t.validTo} IS NULL OR ${t.validTo} >= ${t.validFrom}`),
    index('tnved_doc_rules_code_idx').on(t.codeFrom, t.codeTo),
  ],
);

/** What a person said about one kind of paper on one truck (0176). */
export const batchDocChecks = pgTable(
  'batch_doc_checks',
  {
    batchId: uuid('batch_id').notNull().references(() => batches.id),
    kind: text('kind').notNull(),
    state: text('state').notNull(),
    note: text('note'),
    /** The truck's codes under the kind when it was said: a new one re-opens it. */
    codes: text('codes').array().notNull().default(sql`'{}'`),
    /** Said by attaching the paper: with its last file gone, so is the answer. */
    byFile: boolean('by_file').notNull().default(false),
    checkedBy: uuid('checked_by').notNull().references(() => users.id),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.batchId, t.kind] }),
    check('batch_doc_checks_state_check', sql`${t.state} IN ('ready', 'not_needed')`),
  ],
);

/** Which of the truck's files answers for which kind of paper (0176). */
export const batchDocFiles = pgTable(
  'batch_doc_files',
  {
    batchId: uuid('batch_id').notNull().references(() => batches.id),
    kind: text('kind').notNull(),
    attachmentId: uuid('attachment_id')
      .notNull()
      .references(() => attachments.id, { onDelete: 'cascade' }),
    addedBy: uuid('added_by').notNull().references(() => users.id),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.batchId, t.kind, t.attachmentId] }),
    index('batch_doc_files_attachment_idx').on(t.attachmentId),
  ],
);

/** What a person said about one paper of one PRIXOD (0181) — `batch_doc_checks` one step earlier. Writer: docrules/receipt.ts. */
export const receiptDocChecks = pgTable(
  'receipt_doc_checks',
  {
    receiptId: uuid('receipt_id').notNull().references(() => receipts.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    state: text('state').$type<'waiting' | 'ready' | 'not_needed'>().notNull(),
    /** Who is getting it, while it is waited for. */
    holder: text('holder').$type<'us' | 'client' | 'factory' | 'agent'>(),
    due: date('due'),
    note: text('note'),
    codes: text('codes').array().notNull().default(sql`'{}'`),
    checkedBy: uuid('checked_by').notNull().references(() => users.id),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.receiptId, t.kind] })],
);

/** Which of the prixod's files is the paper (0181). */
export const receiptDocFiles = pgTable(
  'receipt_doc_files',
  {
    receiptId: uuid('receipt_id').notNull().references(() => receipts.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    attachmentId: uuid('attachment_id')
      .notNull()
      .references(() => attachments.id, { onDelete: 'cascade' }),
    addedBy: uuid('added_by').notNull().references(() => users.id),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.receiptId, t.kind, t.attachmentId] }),
    index('receipt_doc_files_attachment_idx').on(t.attachmentId),
  ],
);

/** One SMS to a client (0178): the row is written before the provider is asked. Writer: wms/client-sms/service.ts. */
export const clientSms = pgTable(
  'client_sms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** NULL on a test SMS only. */
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'auto' | 'hand' | 'test'>().notNull(),
    /** 998XXXXXXXXX. */
    phone: text('phone').notNull(),
    status: text('status').$type<'pending' | 'sending' | 'sent' | 'failed' | 'unknown'>().notNull().default('pending'),
    error: text('error'),
    providerRef: text('provider_ref'),
    attempts: integer('attempts').notNull().default(0),
    notBefore: timestamp('not_before', { withTimezone: true }).notNull().defaultNow(),
    queuedBy: uuid('queued_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [
    check('client_sms_kind_check', sql`${t.kind} IN ('auto', 'hand', 'test')`),
    check('client_sms_client_check', sql`(${t.kind} = 'test') = (${t.clientId} IS NULL)`),
    check('client_sms_status_check', sql`${t.status} IN ('pending', 'sending', 'sent', 'failed', 'unknown')`),
    check('client_sms_sent_check', sql`(${t.status} = 'sent') = (${t.sentAt} IS NOT NULL)`),
    uniqueIndex('client_sms_auto_unique').on(t.clientId).where(sql`${t.kind} = 'auto'`),
    index('client_sms_client_idx').on(t.clientId, t.createdAt.desc()),
    index('client_sms_created_idx').on(t.createdAt.desc()),
    index('client_sms_waiting_idx').on(t.notBefore).where(sql`${t.status} IN ('pending', 'sending')`),
  ],
);
