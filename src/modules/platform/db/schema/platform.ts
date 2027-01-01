import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  inet,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';

// Conventions (docs/ARCHITECTURE.md §0): UUIDv7 app-generated PKs for entity
// tables, bigint identity for append-only logs, text+CHECK instead of pg
// enums, timestamptz UTC everywhere, soft delete via active/voided.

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

// ---------------------------------------------------------------------------
// Users & auth
// ---------------------------------------------------------------------------

export const users = pgTable(
  'users',
  {
    id: id(),
    /**
     * NULL only on a person who never signs in (0120): the accountant often
     * has no number for a warehouse worker in China. A login always has one
     * (`users_login_phone_check`) — it is how the login box and the staff bot
     * identify them.
     */
    phone: text('phone').unique(),
    username: text('username').unique(),
    fullName: text('full_name').notNull(),
    /** NULL exactly when `loginEnabled` is false (`users_login_password_check`). */
    passwordHash: text('password_hash'),
    quickPinHash: text('quick_pin_hash'),
    /**
     * Whether this row is a LOGIN at all (0120, the owner's 2b). False = a
     * person who is paid here and never signs in — a worker in a Chinese
     * warehouse: no password, no username, no PIN, no roles, no warehouses.
     * «A colleague now» is `canLogIn` (platform/users/login.ts), never this
     * column or `active` read alone; only platform/users/service.ts writes it,
     * and nothing turns a login back into a no-login row.
     */
    loginEnabled: boolean('login_enabled').notNull().default(true),
    locale: text('locale').notNull().default('ru'),
    // Telegram mute list (spec §11): event type names, or 'all'. The in-app
    // bell is never muted — it mirrors everything.
    mutedNotificationTypes: jsonb('muted_notification_types').notNull().default([]),
    /**
     * Takes their turn at leads that arrive by themselves (migration 0073).
     * A PERSON, not a role: «bizning firmada hamma sotuvchi, lekin hamma lead
     * bilan ishlamaydi» — the owner, the day the first advert lead landed on
     * the admin. `roles.inbound_rota` stays in the schema but nothing reads it.
     */
    inboundRota: boolean('inbound_rota').notNull().default(false),
    /**
     * Which WEBSITE streams this person answers (0110): cargo / buying /
     * general. Ticked on /admin/taqsimot; the website's «who is least busy»
     * question picks among the people ticked for the stream it asks about.
     */
    leadTeams: text('lead_teams').array().notNull().default(sql`'{}'::text[]`),
    /**
     * The @handle typed on /admin/taqsimot for somebody whose Telegram is NOT
     * connected (0110). They still take website visitors; the system just
     * cannot see the conversation. A connected account's own verified handle
     * (`tg_accounts.tg_username`) always wins over this one.
     */
    telegramUsername: text('telegram_username'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('users_locale_check', sql`${t.locale} IN ('ru', 'uz', 'zh-CN', 'en')`),
    check('users_lead_teams_check', sql`${t.leadTeams} <@ ARRAY['cargo', 'buying', 'general']::text[]`),
    check(
      'users_telegram_username_check',
      sql`${t.telegramUsername} IS NULL OR ${t.telegramUsername} ~ '^[A-Za-z][A-Za-z0-9_]{3,31}$'`,
    ),
    check('users_login_password_check', sql`${t.loginEnabled} = (${t.passwordHash} IS NOT NULL)`),
    check('users_login_phone_check', sql`NOT ${t.loginEnabled} OR ${t.phone} IS NOT NULL`),
    check('users_login_username_check', sql`${t.loginEnabled} OR ${t.username} IS NULL`),
    check('users_login_pin_check', sql`${t.loginEnabled} OR ${t.quickPinHash} IS NULL`),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull().unique(),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    deviceLabel: text('device_label'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const loginAttempts = pgTable(
  'login_attempts',
  {
    id: bigint('id', { mode: 'bigint' }).generatedAlwaysAsIdentity().primaryKey(),
    identifier: text('identifier').notNull(),
    ip: inet('ip').notNull(),
    success: boolean('success').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('login_attempts_lookup_idx').on(t.identifier, t.ip, t.createdAt)],
);

// ---------------------------------------------------------------------------
// RBAC (data-driven, spec §16)
// ---------------------------------------------------------------------------

export const roles = pgTable('roles', {
  id: id(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  /** Ships with the app: renameable, but never deletable. */
  isSystem: boolean('is_system').notNull().default(true),
  /**
   * Set the first time someone edits this role's grants. From then on the
   * seed leaves the role alone — otherwise the next deploy would restore
   * every permission the owner had just taken away.
   */
  grantsCustomised: boolean('grants_customised').notNull().default(false),
  /**
   * Grants apply only within the holder's assigned warehouses. A COLUMN
   * rather than the compiled role-name list (migration 0049), so a role
   * invented on /admin/roles can be born scoped instead of silently seeing
   * every warehouse. The screen owns it after birth; the seed only sets it
   * when INSERTING a shipped role.
   */
  warehouseScoped: boolean('warehouse_scoped').notNull().default(false),
  /**
   * In the rotation for leads that arrive by themselves (migration 0065). A
   * COLUMN, like `warehouseScoped` above, and deliberately NOT the funnel's
   * «who may be shown in a dropdown» list — that one re-adds people who have
   * been deactivated, which is the last thing an advert lead should find.
   */
  inboundRota: boolean('inbound_rota').notNull().default(false),
  createdAt: createdAt(),
});

export const permissions = pgTable('permissions', {
  id: id(),
  code: text('code').notNull().unique(),
  description: text('description'),
  createdAt: createdAt(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
    /** 'seed' = shipped with the app, 'admin' = someone chose it. */
    source: text('source').notNull().default('seed'),
  },
  (t) => [
    primaryKey({ columns: [t.roleId, t.permissionId] }),
    check('role_permissions_source_check', sql`${t.source} IN ('seed', 'admin')`),
  ],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })],
);

export const userWarehouses = pgTable(
  'user_warehouses',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.warehouseId] })],
);

// ---------------------------------------------------------------------------
// Warehouses & clients (platform registries)
// ---------------------------------------------------------------------------

export const warehouses = pgTable(
  'warehouses',
  {
    id: id(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    country: varchar('country', { length: 2 }).notNull(),
    type: text('type').notNull(),
    timezone: text('timezone').notNull(),
    batchPrefix: text('batch_prefix').notNull(),
    address: text('address'),
    /**
     * Where the warehouse actually stands (round 100, owner's 9B). NULL means
     * «use the map's built-in point» — the dictionary the map has always
     * drawn from stays as the fallback, so nothing moves until he types a
     * coordinate on the admin form.
     */
    lat: numeric('lat', { precision: 9, scale: 6 }),
    lon: numeric('lon', { precision: 9, scale: 6 }),
    /** Optional storage capacity for the fill indicator (owner request, M6). */
    capacityM3: numeric('capacity_m3', { precision: 12, scale: 2 }),
    /**
     * Does a client collect their cargo here? (owner: only TAS and AND.)
     *
     * Handover used to be a permission alone, which handed every warehouse
     * operator a screen no client would ever stand in front of.
     */
    issuesToClients: boolean('issues_to_clients').notNull().default(false),
    /**
     * May a truck be started here with NO plan? (owner, round 89: take quick
     * loading away from Kashgar.)
     *
     * Per warehouse rather than per role, because roles are shared across the
     * company and `batches.depart_close` — the grant the quick button reads —
     * is also what lets a warehouse depart and close a truck at all. Default
     * true, so nothing changes anywhere until the box is unticked.
     */
    allowsQuickBatch: boolean('allows_quick_batch').notNull().default(true),
    // Letter sequencer state (spec 5.3): position is the 0-based index into
    // the A..ZZ sequence *before* blacklist skipping; cycleNo increments on
    // ZZ→A wrap. Locked with SELECT ... FOR UPDATE at receipt confirmation.
    letterPosition: integer('letter_position').notNull().default(0),
    letterCycleNo: integer('letter_cycle_no').notNull().default(1),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'warehouses_type_check',
      sql`${t.type} IN ('origin', 'hub', 'customs', 'distribution')`,
    ),
    check('warehouses_lat_check', sql`${t.lat} IS NULL OR ${t.lat} BETWEEN -90 AND 90`),
    check('warehouses_lon_check', sql`${t.lon} IS NULL OR ${t.lon} BETWEEN -180 AND 180`),
  ],
);

export const clients = pgTable(
  'clients',
  {
    id: id(),
    clientCode: text('client_code').notNull(),
    name: text('name').notNull(),
    phones: jsonb('phones').notNull().default([]),
    salesManagerId: uuid('sales_manager_id').references(() => users.id),
    messengerNote: text('messenger_note'),
    notes: text('notes'),
    /**
     * CRM follow-up (Phase 2.3). Lives on the client card rather than in a
     * separate table so a sales manager has ONE "who am I calling today"
     * list covering leads and existing clients alike.
     */
    nextActionAt: date('next_action_at'),
    nextActionNote: text('next_action_note'),
    /**
     * The human being behind the code, when one person holds several
     * (Phase 2.3). Declared without a drizzle reference on purpose: the FK
     * exists in SQL, but `crm_people` lives in the wms schema file and
     * platform never imports wms (ARCHITECTURE §0).
     */
    personId: uuid('person_id'),
    /**
     * The language this client reads their cabinet in (migration 0033).
     *
     * NULL means nobody has asked yet — different from "they chose Uzbek" —
     * so the bot may seed it once from Telegram's own language_code and stop
     * guessing the moment the client picks for themselves. Three values, not
     * the staff four: no customer here reads Chinese.
     */
    locale: text('locale'),
    /** The contact person's birthday (0109, his 6d) — reminded on the day. */
    birthday: date('birthday'),
    /** The trade the client is in, and the cargo they bring (0109) — offers target them. */
    sector: text('sector'),
    cargoKinds: text('cargo_kinds').array().notNull().default(sql`'{}'::text[]`),
    /** The day the birthday reminder last went — once a day, whatever restarts. */
    birthdayAlertedOn: date('birthday_alerted_on'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('clients_code_unique').on(t.clientCode),
    check('clients_locale_check', sql`${t.locale} IS NULL OR ${t.locale} IN ('uz', 'ru', 'en')`),
    check('clients_code_upper_check', sql`${t.clientCode} = upper(${t.clientCode})`),
    index('clients_sales_manager_idx').on(t.salesManagerId),
    index('clients_next_action_idx').on(t.nextActionAt),
    index('clients_person_idx').on(t.personId),
  ],
);

// ---------------------------------------------------------------------------
// Settings, currencies, FX, letter blacklist
// ---------------------------------------------------------------------------

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
});

export const currencies = pgTable('currencies', {
  code: varchar('code', { length: 3 }).primaryKey(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

// fx_rates lives in wms.ts since M6: the M0 placeholder was pair-based
// (from/to); costing needs one USD-base rate per currency per date, so
// migration 0012 replaced the (never-written) table wholesale.

export const letterBlacklist = pgTable(
  'letter_blacklist',
  {
    combo: text('combo').primaryKey(),
    addedBy: uuid('added_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'letter_blacklist_combo_check',
      sql`${t.combo} = upper(${t.combo}) AND char_length(${t.combo}) BETWEEN 1 AND 2`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Audit log (append-only; grants stripped in migration SQL) & domain events
// ---------------------------------------------------------------------------

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint('id', { mode: 'bigint' }).generatedAlwaysAsIdentity().primaryKey(),
    actorId: uuid('actor_id').references(() => users.id),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    action: text('action').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_entity_idx').on(t.entityType, t.entityId, t.createdAt),
    index('audit_actor_idx').on(t.actorId, t.createdAt),
    index('audit_warehouse_idx').on(t.warehouseId, t.createdAt),
    // `audit_batch_former_code_idx` (0121, a truck's former names) is created
    // in SQL: a partial expression index whose predicate must equal
    // `FORMER_CODE_PREDICATE('')` in wms/batches/former-codes.ts character for
    // character, like 0119's `receipt_lots_product_key_idx`.
  ],
);

export const events = pgTable(
  'events',
  {
    id: bigint('id', { mode: 'bigint' }).generatedAlwaysAsIdentity().primaryKey(),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
    entityType: text('entity_type'),
    entityId: uuid('entity_id'),
    actorId: uuid('actor_id').references(() => users.id),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [
    index('events_unprocessed_idx')
      .on(t.occurredAt)
      .where(sql`${t.processedAt} IS NULL`),
  ],
);

// ---------------------------------------------------------------------------
// Notifications & Telegram
// ---------------------------------------------------------------------------

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    eventId: bigint('event_id', { mode: 'bigint' }).references(() => events.id),
    channel: text('channel').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('pending'),
    /** Telegram sends that failed; at the cap the row goes terminal. */
    attempts: integer('attempts').notNull().default(0),
    /** When a drain took this row (0082) — a stale claim is put back. */
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    error: text('error'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check('notifications_channel_check', sql`${t.channel} IN ('in_app', 'telegram')`),
    check(
      'notifications_status_check',
      sql`${t.status} IN ('pending', 'sending', 'sent', 'failed', 'muted')`,
    ),
    index('notifications_user_idx').on(t.userId, t.createdAt),
    index('notifications_pending_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'pending'`),
  ],
);

export const telegramLinks = pgTable(
  'telegram_links',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id),
    telegramChatId: bigint('telegram_chat_id', { mode: 'bigint' }).unique(),
    linkCode: text('link_code').unique(),
    status: text('status').notNull().default('pending'),
    linkedAt: timestamp('linked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check('telegram_links_status_check', sql`${t.status} IN ('pending', 'linked', 'revoked')`),
  ],
);

/**
 * The bot's durable one-message waits (0130, Q5 a): «Natijani yozib
 * yuboring», «Hodim» → phone, an advert visit, a cabinet link code — what a
 * person was ASKED for, kept across a restart now that the bot no longer drops
 * what Telegram held while it was down. Memory stays the reader; this table
 * only has to survive the process (telegram/waits.ts is the one writer, raw).
 */
export const telegramChatWaits = pgTable(
  'telegram_chat_waits',
  {
    chatId: bigint('chat_id', { mode: 'bigint' }).notNull(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull().default({}),
    armedAt: timestamp('armed_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.chatId, t.kind] }),
    // Widened by 0141 with 'burst' — the files sent in a row outside a collection (docs/IKKI-ESHIK.md §4.1) —
    // by 0146 with 'receipt_files', a prixod's file collection (docs/PRIXOD-XABARI.md §C.5),
    // and by 0148 with the AI sotuvchi's «✍️ Savolga javob» and «📝 Tuzatish» (spec §2.2, §3.1),
    // and by 0159 with «✍️ Javob yozish» under a case card (stage 1b P2).
    // ONE line on purpose: tests/unit/receipt-arrival.test.ts reads this mirror by its line.
    check('telegram_chat_waits_kind_check', sql`${t.kind} IN ('task', 'staff_entry', 'ad_visit', 'cabinet_link', 'agent_edit', 'agent_price', 'agent_code', 'burst', 'receipt_files', 'agent_answer', 'agent_lesson', 'agent_case', 'receipt_goods', 'client_invoice')`),
    check('telegram_chat_waits_window_check', sql`${t.expiresAt} > ${t.armedAt}`),
    check('telegram_chat_waits_payload_check', sql`jsonb_typeof(${t.payload}) = 'object'`),
    index('telegram_chat_waits_expires_idx').on(t.expiresAt),
  ],
);

/**
 * An unfinished «🧮 Hisoblatish» collection, written behind memory (0139,
 * his 1.8 c: it waits 24 hours and a deploy loses nothing). One per chat;
 * memory stays the reader and this row only has to survive the process
 * (telegram/calc-store.ts is the one writer). The note id is the collection's
 * identity — its files are pre-bound to it, and a landed or added collection
 * is recognised by it. No FK to `calc_requests`: platform names no wms table,
 * so an add collection's request lives in the state. No index on
 * `expires_at`: every write rewrites it, and the hydrate and the nightly prune
 * read the few dozen rows whole.
 */
export const telegramCalcIntakes = pgTable(
  'telegram_calc_intakes',
  {
    chatId: bigint('chat_id', { mode: 'bigint' }).primaryKey(),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    noteId: uuid('note_id').notNull(),
    state: jsonb('state').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
    touchedAt: timestamp('touched_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    unique('telegram_calc_intakes_note_unique').on(t.noteId),
    check('telegram_calc_intakes_state_check', sql`jsonb_typeof(${t.state}) = 'object'`),
    check(
      'telegram_calc_intakes_window_check',
      sql`${t.openedAt} <= ${t.touchedAt} AND ${t.touchedAt} < ${t.expiresAt}`,
    ),
  ],
);

/**
 * «This Telegram message (or this press, by the message pressed) already did
 * its effect» (0130, Q5 a) — one claim per Telegram identity, written in the
 * SAME transaction as the effect (telegram/once.ts, the one writer, raw).
 */
export const telegramOnce = pgTable(
  'telegram_once',
  {
    key: text('key').primaryKey(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'telegram_once_key_check',
      sql`${t.key} ~ '^(m|q):[^:]+:[^:]+:[a-z_]+$' AND length(${t.key}) <= 200`,
    ),
    index('telegram_once_created_idx').on(t.createdAt),
  ],
);

/**
 * The price channel (0128, the owner's F, 2026-10-07): every channel a
 * SETTINGS ADMIN made the bot an administrator of. The ONE row with
 * `connected_at` set is THE channel — there is deliberately no setting, because
 * /admin/settings renders every key as an editable input and would be a door
 * around the vetting. Written only by `telegram/price-channel.ts`.
 */
export const priceChannelChats = pgTable(
  'price_channel_chats',
  {
    chatId: bigint('chat_id', { mode: 'bigint' }).primaryKey(),
    title: text('title').notNull().default(''),
    username: text('username'),
    status: text('status').notNull(),
    rights: jsonb('rights').notNull().default({}),
    admins: jsonb('admins').notNull().default([]),
    memberCount: integer('member_count'),
    addedByUserId: uuid('added_by_user_id')
      .notNull()
      .references(() => users.id),
    connectedAt: timestamp('connected_at', { withTimezone: true }),
    connectedByUserId: uuid('connected_by_user_id').references(() => users.id),
    vettedAt: timestamp('vetted_at', { withTimezone: true }),
    inviteLink: text('invite_link'),
    lastError: text('last_error'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'price_channel_chats_status_check',
      sql`${t.status} IN ('creator','administrator','member','restricted','left','kicked')`,
    ),
    check(
      'price_channel_chats_connected_check',
      sql`(${t.connectedAt} IS NULL) = (${t.connectedByUserId} IS NULL)`,
    ),
    uniqueIndex('price_channel_chats_one_connected')
      .on(sql`(true)`)
      .where(sql`${t.connectedAt} IS NOT NULL`),
  ],
);

/** Who the BOT admitted to a price channel, per channel (0128). */
export const priceChannelMembers = pgTable(
  'price_channel_members',
  {
    chatId: bigint('chat_id', { mode: 'bigint' }).notNull(),
    tgUserId: bigint('tg_user_id', { mode: 'bigint' }).notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    removeReason: text('remove_reason'),
    lastError: text('last_error'),
  },
  (t) => [
    primaryKey({ name: 'price_channel_members_pk', columns: [t.chatId, t.tgUserId] }),
    check(
      'price_channel_members_reason_check',
      sql`(${t.removedAt} IS NULL) = (${t.removeReason} IS NULL) AND (${t.removeReason} IS NULL OR ${t.removeReason} IN ('inactive','unlinked','relinked','left'))`,
    ),
    index('price_channel_members_live_idx')
      .on(t.userId)
      .where(sql`${t.removedAt} IS NULL`),
  ],
);

/**
 * Jamoa guruhi (0134, the owner, 2026-10-20): every Telegram GROUP the bot was
 * added to. The ONE row with `active_from` set is THE staff group — a row and
 * never a setting, the price channel's reason. Written only by
 * `telegram/staff-group.ts`.
 */
export const staffGroupChats = pgTable(
  'staff_group_chats',
  {
    chatId: bigint('chat_id', { mode: 'bigint' }).primaryKey(),
    chatType: text('chat_type').notNull(),
    title: text('title').notNull().default(''),
    status: text('status').notNull(),
    canPost: boolean('can_post'),
    memberCount: integer('member_count'),
    addedByUserId: uuid('added_by_user_id').references(() => users.id),
    activeFrom: timestamp('active_from', { withTimezone: true }),
    activeByUserId: uuid('active_by_user_id').references(() => users.id),
    vettedAt: timestamp('vetted_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('staff_group_chats_type_check', sql`${t.chatType} IN ('group','supergroup')`),
    check(
      'staff_group_chats_status_check',
      sql`${t.status} IN ('creator','administrator','member','restricted','left','kicked')`,
    ),
    check('staff_group_chats_active_check', sql`(${t.activeFrom} IS NULL) = (${t.activeByUserId} IS NULL)`),
    uniqueIndex('staff_group_chats_one_active')
      .on(sql`(true)`)
      .where(sql`${t.activeFrom} IS NOT NULL`),
  ],
);

/**
 * One row per thing said in the staff group (0134): the claim is the UNIQUE
 * `dedupe_key`, so nobody is praised twice in front of everybody; a rating
 * row keeps the standings it posted.
 */
export const staffGroupPosts = pgTable(
  'staff_group_posts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    subjectUserId: uuid('subject_user_id').references(() => users.id, { onDelete: 'set null' }),
    html: text('html').notNull(),
    mediaAttachmentId: uuid('media_attachment_id').references(() => attachments.id, { onDelete: 'set null' }),
    standings: jsonb('standings'),
    status: text('status').notNull().default('pending'),
    skipReason: text('skip_reason'),
    chatId: bigint('chat_id', { mode: 'bigint' }),
    messageId: integer('message_id'),
    attempts: integer('attempts').notNull().default(0),
    notBefore: timestamp('not_before', { withTimezone: true }),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: createdAt(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [
    unique('staff_group_posts_dedupe_unique').on(t.dedupeKey),
    check(
      'staff_group_posts_kind_check',
      sql`${t.kind} IN ('client','won','first_cargo','rating','champion','test')`,
    ),
    check('staff_group_posts_status_check', sql`${t.status} IN ('pending','sending','sent','failed','skipped')`),
    check(
      'staff_group_posts_skip_check',
      sql`(${t.status} = 'skipped') = (${t.skipReason} IS NOT NULL) AND (${t.skipReason} IS NULL OR ${t.skipReason} IN ('no_group','stale','group_changed'))`,
    ),
    check(
      'staff_group_posts_sent_check',
      sql`${t.status} <> 'sent' OR (${t.messageId} IS NOT NULL AND ${t.chatId} IS NOT NULL AND ${t.sentAt} IS NOT NULL)`,
    ),
    index('staff_group_posts_pending_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'pending'`),
    index('staff_group_posts_kind_idx').on(t.kind, t.createdAt.desc()),
  ],
);

/**
 * The staff group's GIFs and photos (0134): Telegram's id for the bytes, typed
 * by the method that minted it, and when each was last shown — the rotation.
 */
export const staffGroupMedia = pgTable(
  'staff_group_media',
  {
    attachmentId: uuid('attachment_id')
      .primaryKey()
      .references(() => attachments.id, { onDelete: 'cascade' }),
    telegramFileId: text('telegram_file_id'),
    telegramSentAs: text('telegram_sent_as'),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'staff_group_media_sent_as_check',
      sql`${t.telegramSentAs} IS NULL OR ${t.telegramSentAs} IN ('animation','photo')`,
    ),
    check(
      'staff_group_media_cache_pair_check',
      sql`(${t.telegramFileId} IS NULL) = (${t.telegramSentAs} IS NULL)`,
    ),
  ],
);

/**
 * What is wrong with the system right now (0115) — one row per standing
 * fault, deleted when it clears. `since` is written once; a repeat moves
 * only `detail`/`updatedAt`. Written by platform/diagnostics/signals.ts and
 * nothing else.
 */
export const systemSignals = pgTable('system_signals', {
  key: text('key').primaryKey(),
  since: timestamp('since', { withTimezone: true }).notNull().defaultNow(),
  /** The disk's alarm step (0 / 80 / 90); every other signal leaves it 0. */
  level: integer('level').notNull().default(0),
  detail: text('detail'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The server's own errors (0115), one COUNTED row per digest, so the number in
 * a staff screenshot can be looked up. Written on a side connection by
 * platform/diagnostics/errors.ts; read by /admin/xatolar.
 */
export const systemErrors = pgTable(
  'system_errors',
  {
    key: text('key').primaryKey(),
    digest: text('digest'),
    kind: text('kind').notNull(),
    path: text('path'),
    message: text('message').notNull(),
    stack: text('stack'),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    count: integer('count').notNull().default(1),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('system_errors_kind_check', sql`${t.kind} IN ('render', 'action', 'route', 'other')`),
    index('system_errors_last_seen_idx').on(t.lastSeenAt.desc()),
  ],
);

/**
 * Client cabinet links (Phase 2.2): a CLIENT (not a staff user) connected to
 * the same bot via a one-time code minted by staff. A chat may represent
 * several clients (broker) and a client may have several chats.
 */
/** One message the office sent to its clients through the bot (0109). */
export const broadcasts = pgTable(
  'broadcasts',
  {
    id: uuid('id').primaryKey(),
    body: text('body').notNull().default(''),
    audience: jsonb('audience').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    total: integer('total').notNull().default(0),
    sent: integer('sent').notNull().default(0),
    failed: integer('failed').notNull().default(0),
  },
  (t) => [check('broadcasts_body_check', sql`length(${t.body}) <= 4096`)],
);

/** One chat a broadcast goes to — per CHAT, so three codes on one phone get it once. */
export const broadcastRecipients = pgTable(
  'broadcast_recipients',
  {
    broadcastId: uuid('broadcast_id')
      .notNull()
      .references(() => broadcasts.id, { onDelete: 'cascade' }),
    chatId: bigint('chat_id', { mode: 'bigint' }).notNull(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    status: text('status').notNull().default('pending'),
    error: text('error'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.broadcastId, t.chatId] }),
    check('broadcast_recipients_status_check', sql`${t.status} IN ('pending', 'sending', 'sent', 'failed')`),
    index('broadcast_recipients_pending_idx').on(t.broadcastId).where(sql`${t.status} = 'pending'`),
  ],
);

export const clientTelegramLinks = pgTable(
  'client_telegram_links',
  {
    id: id(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    telegramChatId: bigint('telegram_chat_id', { mode: 'bigint' }),
    linkCode: text('link_code').unique(),
    status: text('status').notNull().default('pending'),
    linkedAt: timestamp('linked_at', { withTimezone: true }),
    /** NULL = the client linked THEMSELVES by sharing their number (item 13). */
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'client_telegram_links_status_check',
      sql`${t.status} IN ('pending', 'linked', 'revoked')`,
    ),
    index('client_telegram_links_client_idx').on(t.clientId),
    index('client_telegram_links_chat_idx').on(t.telegramChatId),
  ],
);

// ---------------------------------------------------------------------------
// Attachments (polymorphic files, spec 4.8)
// ---------------------------------------------------------------------------

export const attachments = pgTable(
  'attachments',
  {
    id: id(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    kind: text('kind').notNull().default('file'),
    storageKey: text('storage_key').notNull().unique(),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    thumb200Key: text('thumb_200_key'),
    thumb800Key: text('thumb_800_key'),
    uploadedBy: uuid('uploaded_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('attachments_kind_check', sql`${t.kind} IN ('photo', 'file', 'generated')`),
    index('attachments_entity_idx').on(t.entityType, t.entityId),
  ],
);

/**
 * Custom fields (owner: "hech qanday biznes-obyekt hard-coded bo'lmasin").
 *
 * Which OBJECTS may carry them is a table rather than a CHECK constraint: a
 * CHECK has to be edited in the SQL, in the drizzle schema, in a zod enum and
 * in a TypeScript union in lockstep, which is exactly the hard-coding the
 * owner asked to be rid of. `custom_entities` is synced from the registry in
 * `platform/fields/registry.ts` by the seed, and a later phase inserts the
 * owner's own entities straight into it.
 */
export const customEntities = pgTable('custom_entities', {
  code: text('code').primaryKey(),
  sortOrder: integer('sort_order').notNull().default(100),
  active: boolean('active').notNull().default(true),
  /** Owner-born rows carry their own label; registry rows keep i18n keys. */
  label: text('label'),
  /** True = the owner invented it (phase 8); the seed must never touch it. */
  isCustom: boolean('is_custom').notNull().default(false),
  /** ANY-of write list for records+fields; [] = all staff; NULL = registry. */
  writePermissions: jsonb('write_permissions'),
  createdAt: createdAt(),
});

/**
 * Phase 8: the records of an owner-invented object. Thin on purpose — a
 * NAME the row is recognised by, and everything else is custom fields,
 * which is the whole point of the phase. Deactivated, never deleted: tasks
 * and field answers hang off the id.
 */
export const customRecords = pgTable(
  'custom_records',
  {
    id: id(),
    entityCode: text('entity_code')
      .notNull()
      .references(() => customEntities.code),
    name: text('name').notNull(),
    note: text('note'),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('custom_records_entity_idx').on(t.entityCode, t.active, t.name)],
);

/** One field definition. `type` drives the widget, the validation and storage. */
export const customFields = pgTable(
  'custom_fields',
  {
    id: id(),
    entityType: text('entity_type')
      .notNull()
      .references(() => customEntities.code),
    label: text('label').notNull(),
    type: text('type').notNull(),
    /** Choices for select / multiselect; empty for every other type. */
    options: jsonb('options').notNull().default([]),
    /** A hint rendered under the input. */
    help: text('help'),
    /** {min,max,minLength,maxLength,pattern} — server-checked, input-mirrored. */
    rules: jsonb('rules').notNull().default({}),
    /** {fieldId, values:[…]} — render only when another field answers so. */
    showIf: jsonb('show_if'),
    required: boolean('required').notNull().default(false),
    /** Appears as a column and a filter on the list screen. */
    onList: boolean('on_list').notNull().default(false),
    /** For type='lookup': which entity the answer points at. */
    lookupEntity: text('lookup_entity').references(() => customEntities.code),
    sortOrder: integer('sort_order').notNull().default(100),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'custom_fields_type_check',
      sql`${t.type} IN ('text', 'textarea', 'number', 'date', 'select', 'multiselect', 'checkbox', 'phone', 'url', 'money', 'lookup', 'file')`,
    ),
    check(
      'custom_fields_lookup_check',
      sql`(${t.type} = 'lookup') = (${t.lookupEntity} IS NOT NULL)`,
    ),
    uniqueIndex('custom_fields_label_unique').on(t.entityType, sql`lower(${t.label})`),
    unique('custom_fields_id_entity_uk').on(t.id, t.entityType),
  ],
);

/**
 * One answer per (field, record), in a column of the right TYPE.
 *
 * A single jsonb blob sorted numbers as text and could not be indexed for a
 * range filter — and the owner asked to filter and sort by these fields, so
 * "5" ordering before "40" is a wrong answer rather than a cosmetic one.
 * `value_ref` holds a lookup's target row or a file field's attachment group;
 * it carries no foreign key because its table varies by field.
 */
export const customFieldValues = pgTable(
  'custom_field_values',
  {
    fieldId: uuid('field_id').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    valueText: text('value_text'),
    valueNum: numeric('value_num'),
    valueDate: date('value_date'),
    valueBool: boolean('value_bool'),
    valueList: jsonb('value_list'),
    valueRef: uuid('value_ref'),
    valueCcy: varchar('value_ccy', { length: 3 }).references(() => currencies.code),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.fieldId, t.entityId] }),
    foreignKey({
      columns: [t.fieldId, t.entityType],
      foreignColumns: [customFields.id, customFields.entityType],
      name: 'custom_field_values_field_fk',
    }).onDelete('cascade'),
    index('custom_field_values_entity_idx').on(t.entityType, t.entityId),
    index('custom_field_values_text_idx').on(t.fieldId, t.valueText),
    index('custom_field_values_num_idx').on(t.fieldId, t.valueNum),
    index('custom_field_values_date_idx').on(t.fieldId, t.valueDate),
    index('custom_field_values_ref_idx').on(t.valueRef),
  ],
);

/**
 * Tasks (owner: "tasklar calendarlar").
 *
 * The entity link reuses `custom_entities`, so a task hangs off any object the
 * registry knows — and the owner's own entities, when they arrive, carry tasks
 * without another migration. Both columns null = a standalone task.
 *
 * Deliberately NOT a replacement for the CRM follow-up on a lead: that is a
 * reminder someone sets for themselves, this is work one person gives another,
 * with a due time and a closing note. `/bugun` shows both in one list.
 */
export const taskTypes = pgTable(
  'task_types',
  {
    id: id(),
    name: text('name').notNull(),
    icon: text('icon'),
    sortOrder: integer('sort_order').notNull().default(100),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('task_types_name_unique').on(sql`lower(${t.name})`)],
);

export const tasks = pgTable(
  'tasks',
  {
    id: id(),
    title: text('title').notNull(),
    note: text('note'),
    typeId: uuid('type_id').references(() => taskTypes.id),
    assigneeId: uuid('assignee_id')
      .notNull()
      .references(() => users.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    /** Optional: "sometime" is a real answer, and a forced date is a fake one. */
    dueAt: timestamp('due_at', { withTimezone: true }),
    /** Most deadlines are a DAY; the flag keeps "Friday" off 00:00. */
    allDay: boolean('all_day').notNull().default(true),
    status: text('status').notNull().default('open'),
    doneAt: timestamp('done_at', { withTimezone: true }),
    doneBy: uuid('done_by').references(() => users.id),
    /** What actually happened — the answer, not the question. */
    result: text('result'),
    entityType: text('entity_type').references(() => customEntities.code),
    entityId: uuid('entity_id'),
    priority: integer('priority').notNull().default(2),
    /** 'day' | 'week' | 'month', or null for a one-off. */
    repeatUnit: text('repeat_unit'),
    repeatEvery: integer('repeat_every').notNull().default(1),
    /** Shared by every occurrence of one rule. */
    seriesId: uuid('series_id'),
    /**
     * Where the task came from (0124): 'hand' (the web form, the staff bot),
     * 'calc' (a calculation job), 'calc_return' (the VED's hand-back),
     * 'promise' (a payment promise's call), 'automation' (a rule), 'agent' (the
     * AI seller asked a person for a call-back or a pickup, 3a). NULL = made
     * before 0124 and read as given by hand. Never taken from a form post — a
     * forged 'calc' would strip a hand task of its buttons.
     */
    origin: text('origin'),
    /** The record whose clock the task carries: the calc request ('calc') or
     * the payment promise ('promise'). No FK — the task is history. */
    boundId: uuid('bound_id'),
    /** «👀 Qabul qildim» (docs/TELEGRAM-TOPSHIRIQ.md), once. */
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    /** The author's last «🔔 Eslatish»; at most one per half hour. */
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    /** The author's own Telegram messages the task was given with:
     * `{chatId, messageId}[]`, forwarded to the assignee before the text. */
    sourceMessages: jsonb('source_messages'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // 0159: + the reserved `agent` (stage 3a's call-back and hand-over tasks). `TASK_ORIGINS` is NOT widened until then.
    check(
      'tasks_origin_check',
      sql`${t.origin} IS NULL OR ${t.origin} IN ('hand', 'calc', 'calc_return', 'promise', 'automation', 'agent')`,
    ),
    check(
      'tasks_bound_check',
      sql`${t.boundId} IS NULL OR (${t.origin} IS NOT NULL AND ${t.origin} IN ('calc', 'promise'))`,
    ),
    check(
      'tasks_source_messages_check',
      sql`${t.sourceMessages} IS NULL OR jsonb_typeof(${t.sourceMessages}) = 'array'`,
    ),
    check('tasks_status_check', sql`${t.status} IN ('open', 'done', 'cancelled')`),
    check('tasks_priority_check', sql`${t.priority} BETWEEN 1 AND 3`),
    check('tasks_entity_check', sql`(${t.entityType} IS NULL) = (${t.entityId} IS NULL)`),
    check('tasks_done_check', sql`(${t.status} = 'done') = (${t.doneAt} IS NOT NULL)`),
    check(
      'tasks_repeat_check',
      sql`${t.repeatUnit} IS NULL OR ${t.repeatUnit} IN ('day', 'week', 'month')`,
    ),
    check('tasks_repeat_every_check', sql`${t.repeatEvery} BETWEEN 1 AND 365`),
    // "Every week" starting when? A rule with no deadline has nothing to
    // repeat from.
    check('tasks_repeat_needs_due', sql`${t.repeatUnit} IS NULL OR ${t.dueAt} IS NOT NULL`),
    index('tasks_assignee_idx').on(t.assigneeId, t.status, t.dueAt),
    index('tasks_entity_idx').on(t.entityType, t.entityId),
    // «📤 Men bergan»: a person's open given tasks (0124).
    index('tasks_author_idx').on(t.createdBy, t.status),
  ],
);

/**
 * Phase 7: automation rules — «when X, do Y» rows the owner writes on a
 * form. The trigger is either a funnel stage (lead or deal entering it) or
 * a curated domain event; the action's varying shape lives in jsonb the
 * service validates with zod on write and again on read.
 */
export const automationRules = pgTable(
  'automation_rules',
  {
    id: id(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    triggerType: text('trigger_type').notNull(),
    /** Un-FK'd on purpose: lead OR deal stage by trigger_type, and a deleted
     * stage should orphan the rule, not survive because of it. */
    triggerStageId: uuid('trigger_stage_id'),
    triggerEvent: text('trigger_event'),
    actionType: text('action_type').notNull(),
    actionConfig: jsonb('action_config').notNull().default({}),
    /**
     * «Only if the cargo is more than 5 kub», «only Instagram leads» — a list
     * of {field, op, value}, ANDed (migration 0067). Empty matches everything,
     * which is what every rule written before this had.
     */
    conditions: jsonb('conditions').notNull().default([]),
    /** How long a card may sit still; only read by the two time triggers. */
    staleDays: integer('stale_days'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    fireCount: integer('fire_count').notNull().default(0),
    lastFiredAt: timestamp('last_fired_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'automation_rules_trigger_check',
      sql`${t.triggerType} IN ('lead_stage', 'deal_stage', 'event', 'lead_stale', 'deal_stale')`,
    ),
    check(
      'automation_rules_trigger_target_check',
      sql`(${t.triggerType} IN ('lead_stage', 'deal_stage') AND ${t.triggerStageId} IS NOT NULL) OR (${t.triggerType} = 'event' AND ${t.triggerEvent} IS NOT NULL) OR (${t.triggerType} IN ('lead_stale', 'deal_stale') AND ${t.triggerStageId} IS NOT NULL AND ${t.staleDays} IS NOT NULL)`,
    ),
    check('automation_rules_action_check', sql`${t.actionType} IN ('create_task', 'notify')`),
    index('automation_rules_trigger_idx').on(t.triggerType, t.active),
  ],
);

/**
 * What a TIME trigger has already said (migration 0067).
 *
 * A move-triggered rule fires on an event, which happens once. A time trigger
 * fires on a CONDITION, which stays true every hour until somebody acts — so
 * without this the sweep would open the same task every sweep for ever, which
 * is how people learn to ignore the thing that was meant to save them. The
 * unique index IS the mechanism rather than a check somebody can forget: the
 * sweep inserts first and only acts when the insert wins.
 */
export const automationFires = pgTable(
  'automation_fires',
  {
    id: id(),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => automationRules.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    firedAt: timestamp('fired_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('automation_fires_once_idx').on(t.ruleId, t.entityType, t.entityId),
    index('automation_fires_rule_idx').on(t.ruleId, t.firedAt),
  ],
);

/**
 * Round 57: a saved list view — a named query string for one screen.
 *
 * The whole engine is this table plus a navigation: every list already
 * filters, sorts and picks its columns through URL params, so a view stores
 * what was in the address bar and applying it is a link. A screen that grows
 * a new filter next month is savable without a migration.
 *
 * `userId` NULL = published to everyone (admin only); `isDefault` is personal
 * by construction (see the migration's comment and the CHECK).
 */
export const listViews = pgTable(
  'list_views',
  {
    id: id(),
    screen: text('screen').notNull(),
    name: text('name').notNull(),
    query: text('query').notNull().default(''),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    isDefault: boolean('is_default').notNull().default(false),
    pinned: boolean('pinned').notNull().default(false),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('list_views_default_check', sql`${t.isDefault} = false OR ${t.userId} IS NOT NULL`),
    index('list_views_screen_idx').on(t.screen, t.userId),
  ],
);

/**
 * «Tez-tez» (0111): how often a person opens each menu tab, and which ones
 * they starred. `href` is a TAB's own link — the visit route refuses anything
 * the viewer is not offered — and `score` decays in SQL with a 14-day
 * half-life (`platform/nav/usage.ts`).
 */
export const navUsage = pgTable(
  'nav_usage',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    href: text('href').notNull(),
    starred: boolean('starred').notNull().default(false),
    starredAt: timestamp('starred_at', { withTimezone: true }),
    score: doublePrecision('score').notNull().default(0),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.href] }),
    check('nav_usage_href_check', sql`${t.href} LIKE '/%' AND length(${t.href}) <= 64`),
    check('nav_usage_score_check', sql`${t.score} >= 0 AND ${t.score} <> 'NaN'::double precision`),
    check('nav_usage_starred_check', sql`${t.starred} = (${t.starredAt} IS NOT NULL)`),
  ],
);

/**
 * Canned replies (round 67). `user_id` NULL = the company's, admin-written;
 * otherwise it is that person's and nobody else sees it — the same ownership
 * rule `list_views` uses, for the same reason.
 */
export const replyTemplates = pgTable(
  'reply_templates',
  {
    id: id(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** Holds `{ism}` / `{kod}` verbatim; they are filled where the client is known. */
    body: text('body').notNull(),
    sortOrder: integer('sort_order').notNull().default(100),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('reply_templates_owner_idx').on(t.userId, t.sortOrder)],
);

/**
 * Zametkalar — the things the office sends the same customers over and over,
 * kept once and re-sent from the staff bot with one tap (owner, 2026-09-05:
 * «har doim ishlatadgan rasim file text … tanlaganda bot qayta jonatb berishi
 * kerak»).
 *
 * THREE things and no more, his own correction the same evening: a name, the
 * text saying what it is, and files. The coordinate and the address fields
 * that shipped in 0097 made the screen read as a warehouse form, which is the
 * opposite of a library everybody keeps their own things in.
 *
 * `user_id` NULL = the COMPANY's, offered to everybody; otherwise it is that
 * person's alone — `reply_templates`' column, and the same one-line read.
 */
export const staffNotes = pgTable(
  'staff_notes',
  {
    id: id(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** What the thing IS. Optional: a note that is only a file is a real note. */
    body: text('body'),
    sortOrder: integer('sort_order').notNull().default(100),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('staff_notes_owner_idx').on(t.userId, t.sortOrder)],
);

/**
 * One file used by one note.
 *
 * The bytes stay ordinary `attachments`, so the off-site object copy, the
 * thumbnails and the delete path need no new machinery — but that table is
 * shared by nine entity types and carries neither an order nor anything
 * Telegram-shaped, so a note's own facts about its file live here.
 */
export const staffNoteParts = pgTable(
  'staff_note_parts',
  {
    id: id(),
    noteId: uuid('note_id')
      .notNull()
      .references(() => staffNotes.id, { onDelete: 'cascade' }),
    attachmentId: uuid('attachment_id')
      .notNull()
      .references(() => attachments.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(100),
    /**
     * Which Telegram method carries this file. A photograph shows in the
     * chat; a document keeps every pixel. Never derived from `size_bytes` at
     * send time — sendPhoto refuses on bytes, on width+height summed AND on
     * the ratio, and `attachments` stores no dimensions.
     */
    sendAs: text('send_as').notNull().default('photo'),
    /** Telegram's id for these exact bytes; a cache with a verified fallback. */
    telegramFileId: text('telegram_file_id'),
    /** Which method minted it — a file_id is typed by the method that made it. */
    telegramSentAs: text('telegram_sent_as'),
    createdAt: createdAt(),
  },
  (t) => [
    check('staff_note_parts_send_as_check', sql`${t.sendAs} IN ('photo', 'document')`),
    check(
      'staff_note_parts_sent_as_check',
      sql`${t.telegramSentAs} IS NULL OR ${t.telegramSentAs} IN ('photo', 'document')`,
    ),
    check(
      'staff_note_parts_cache_pair_check',
      sql`(${t.telegramFileId} IS NULL) = (${t.telegramSentAs} IS NULL)`,
    ),
    index('staff_note_parts_note_idx').on(t.noteId, t.sortOrder),
    uniqueIndex('staff_note_parts_attachment_uniq').on(t.attachmentId),
  ],
);

/**
 * One customer message per thing that happened, claimed before it is sent
 * (migration 0076, round 98).
 *
 * The owner: «mashinadan yuk tushganda yukingiz keldi deb har bir karobka
 * uchun habar jonatyabti». The client's arrival notice was emitted inside the
 * unload scanner's per-scan transaction, so one carton was one message — and
 * the «accept the rest» button, which feeds one input per short code through
 * the same door, could send a customer two hundred.
 *
 * The unique index on (client, kind, ref) is the guarantee: the first box that
 * lands claims the notice with `ON CONFLICT DO NOTHING` inside the movement's
 * own transaction, and every box after it finds the claim taken. `send_after`
 * is the window that lets the rest of the truck be scanned before the message
 * goes, so the totals it prints are the real ones — and because the claim is a
 * ROW rather than something held in memory, a restart in that window delays
 * the message instead of losing it.
 */
export const clientNotices = pgTable(
  'client_notices',
  {
    id: id(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    /** What happened — `arrived_uz` today. */
    kind: text('kind').notNull(),
    /** What it happened TO: a batch for an arrival, so one truck notifies once. */
    refType: text('ref_type').notNull(),
    refId: uuid('ref_id').notNull(),
    status: text('status').notNull().default('pending'),
    /** Not before this; `finishUnload` pulls it forward to now. */
    sendAfter: timestamp('send_after', { withTimezone: true }).notNull().defaultNow(),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /**
     * When the STAFF side was told (0090). Its own fence, deliberately not
     * `status`: that column is about reaching the customer's Telegram, and
     * the seller's message, the deal's cargo trigger and the automation rules
     * need no Telegram at all — a client who never opened the bot must not
     * cost their seller the notification.
     */
    staffNotifiedAt: timestamp('staff_notified_at', { withTimezone: true }),
    /** Who was scanning when the truck landed — the event's actor (0090). */
    claimedBy: uuid('claimed_by').references(() => users.id),
    /** When this sweep took the row (0090) — the drain's own reclaim clock. */
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('client_notices_once').on(t.clientId, t.kind, t.refType, t.refId),
    index('client_notices_due').on(t.sendAfter).where(sql`status = 'pending'`),
    index('client_notices_staff_due')
      .on(t.sendAfter)
      .where(sql`staff_notified_at IS NULL`),
    check(
      'client_notices_status_check',
      sql`${t.status} IN ('pending', 'sending', 'sent', 'failed', 'skipped')`,
    ),
  ],
);

/**
 * What has already been copied off this machine, object by object.
 *
 * The database dump is one file a night and needs no ledger; the object store
 * is tens of thousands of photographs that must each be uploaded exactly once,
 * across nights, across restarts and across a backlog that takes days to
 * drain. Asking the destination «do you have this one?» would be an API call
 * per photograph per night; a row is the cheap, durable answer.
 *
 * The DESTINATION is half the key on purpose: pointing the backup somewhere
 * new must read as «nothing is there yet», not as «all done».
 *
 * A row is never deleted when its attachment is. A backup that follows
 * deletions is not a backup.
 */
export const backupObjects = pgTable(
  'backup_objects',
  {
    storageKey: text('storage_key').notNull(),
    /** 'drive' or 's3' — whichever destination holds this copy. */
    destination: text('destination').notNull(),
    /** What the destination said it stored, never what was sent. */
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /** Drive file id, or the S3 object key — so a restore need not search. */
    remoteRef: text('remote_ref').notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.storageKey, t.destination] }),
    index('backup_objects_dest_idx').on(t.destination, t.storageKey),
  ],
);
