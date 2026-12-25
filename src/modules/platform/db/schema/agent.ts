import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { attachments, broadcasts, clients, tasks, users } from './platform';
import { calcOffers, calcRequests, leads, tgAccounts, tgMessages } from './wms';

/**
 * AI sotuvchi (0138, docs/AI-SOTUVCHI.md §17) — a file of its own, like debt.ts,
 * so the round's eleven tables do not sit in the middle of wms.ts.
 *
 * Nothing that existed before gains a column (review build-10): every fact the
 * agent keeps lives here, so a whole-row read of tg_outbox or tg_messages on a
 * database one migration behind names exactly what it names today.
 */

const AGENT_LOCALE_SQL = sql.raw(`('uz', 'uz_cyrl', 'ru', 'en', 'fa', 'zh')`);

/**
 * The one row that says whether the agent runs, for whom, and how far. `auto`
 * is in the CHECK for the phase that earns it and refused by every writer in
 * this one (§17.1: shadow only — he approves every message).
 */
export const agentConfig = pgTable(
  'agent_config',
  {
    id: smallint('id').primaryKey().default(1),
    mode: text('mode').notNull().default('off'),
    /** Whose personal account the agent speaks from — the person who approves. */
    ownerUserId: uuid('owner_user_id').references(() => users.id),
    /** The old server's copy of the session confirmed gone (review ban-9). */
    sessionExclusiveAt: timestamp('session_exclusive_at', { withTimezone: true }),
    sessionExclusiveBy: uuid('session_exclusive_by').references(() => users.id),
    humanPauseMin: integer('human_pause_min').notNull().default(120),
    dailyDraftCap: integer('daily_draft_cap').notNull().default(150),
    dailyTokenCap: integer('daily_token_cap').notNull().default(3_000_000),
    startedAt: timestamp('started_at', { withTimezone: true }),
    styleGuide: text('style_guide'),
    styleGuideProposed: text('style_guide_proposed'),
    styleApprovedAt: timestamp('style_approved_at', { withTimezone: true }),
    styleApprovedBy: uuid('style_approved_by').references(() => users.id),
    /** His avia rate (§17.14, «kg uchun 17$»); NULL = avia is not quoted. */
    aviaUsdPerKg: numeric('avia_usd_per_kg', { precision: 10, scale: 2 }).default('17'),
    aviaRateSetAt: timestamp('avia_rate_set_at', { withTimezone: true }),
    aviaRateSetBy: uuid('avia_rate_set_by').references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('agent_config_singleton_check', sql`${t.id} = 1`),
    check('agent_config_mode_check', sql`${t.mode} IN ('off', 'shadow', 'auto')`),
    check('agent_config_pause_check', sql`${t.humanPauseMin} BETWEEN 1 AND 10080`),
    check('agent_config_caps_check', sql`${t.dailyDraftCap} >= 0 AND ${t.dailyTokenCap} >= 0`),
    check(
      'agent_config_avia_check',
      sql`${t.aviaUsdPerKg} IS NULL OR (${t.aviaUsdPerKg} > 0 AND ${t.aviaUsdPerKg} < 1000 AND ${t.aviaUsdPerKg} <> 'NaN'::numeric)`,
    ),
    check(
      'agent_config_session_check',
      sql`(${t.sessionExclusiveAt} IS NULL) = (${t.sessionExclusiveBy} IS NULL)`,
    ),
    check(
      'agent_config_on_check',
      sql`${t.mode} = 'off' OR (${t.ownerUserId} IS NOT NULL AND ${t.sessionExclusiveAt} IS NOT NULL)`,
    ),
  ],
);

/** One row per (account, Telegram person): what the agent knows about the chat itself. */
export const agentConversations = pgTable(
  'agent_conversations',
  {
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    locale: text('locale'),
    /** A person wrote here himself: the agent stands down until then (his 7 ⭐, 120 min). */
    humanUntil: timestamp('human_until', { withTimezone: true }),
    mutedAt: timestamp('muted_at', { withTimezone: true }),
    muteReason: text('mute_reason'),
    peerTypingAt: timestamp('peer_typing_at', { withTimezone: true }),
    strangerCardAt: timestamp('stranger_card_at', { withTimezone: true }),
    identityClientId: uuid('identity_client_id').references(() => clients.id),
    identityLeadId: uuid('identity_lead_id').references(() => leads.id),
    identityStrength: text('identity_strength'),
    /** In the account's own contacts, as the listener last read it — no stranger card for a contact (fit-7). */
    peerContact: boolean('peer_contact'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.managerUserId, t.peerId] }),
    check('agent_conversations_locale_check', sql`${t.locale} IS NULL OR ${t.locale} IN ${AGENT_LOCALE_SQL}`),
    check(
      'agent_conversations_strength_check',
      sql`${t.identityStrength} IS NULL OR ${t.identityStrength} IN ('phone', 'cabinet', 'rule', 'typed_code', 'lead')`,
    ),
  ],
);

/** The ledger of every model run: reserved first (the cap), settled with its outcome and its tokens. */
export const agentRuns = pgTable(
  'agent_runs',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    trigger: text('trigger').notNull(),
    anchorTgMessageId: bigint('anchor_tg_message_id', { mode: 'bigint' }),
    attempt: smallint('attempt').notNull().default(0),
    sourceKey: text('source_key'),
    model: text('model'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
    cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
    toolCalls: jsonb('tool_calls').notNull().default([]),
    durationMs: integer('duration_ms'),
    outcome: text('outcome').notNull().default('reserved'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // 0159 re-made it (stage 1b): + `case_answer`, and the values later stages were promised — reserved, written by no
    // code before its stage (`tests/unit/agent-engine-reserved.test.ts`). No `replay` (his 14 c, 2026-11-21).
    check(
      'agent_runs_trigger_check',
      sql`${t.trigger} IN ('inbound', 'owner_edit', 'calc_answer', 'hand_back', 'style', 'case_answer', 'channel', 'followup', 'campaign', 'reading', 'act_result', 'staff_event', 'timer')`,
    ),
    check(
      'agent_runs_outcome_check',
      sql`${t.outcome} IN ('reserved', 'draft', 'no_reply', 'notice', 'stood_down', 'refused', 'capped', 'error')`,
    ),
    check(
      'agent_runs_tokens_check',
      sql`${t.inputTokens} >= 0 AND ${t.outputTokens} >= 0 AND ${t.cacheReadTokens} >= 0 AND ${t.cacheWriteTokens} >= 0`,
    ),
    check('agent_runs_anchor_check', sql`${t.trigger} <> 'inbound' OR ${t.anchorTgMessageId} IS NOT NULL`),
    uniqueIndex('agent_runs_inbound_unique')
      .on(t.managerUserId, t.peerId, t.anchorTgMessageId, t.attempt)
      .where(sql`${t.trigger} = 'inbound'`),
    uniqueIndex('agent_runs_source_unique')
      .on(t.managerUserId, t.peerId, t.trigger, t.sourceKey)
      .where(sql`${t.sourceKey} IS NOT NULL`),
    index('agent_runs_day_idx').on(t.createdAt),
  ],
);

/** A reply the agent proposes. Nothing reaches the customer until its account holder presses ✅. */
export const agentDrafts = pgTable(
  'agent_drafts',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    runId: uuid('run_id').references(() => agentRuns.id),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    clientId: uuid('client_id').references(() => clients.id),
    leadId: uuid('lead_id').references(() => leads.id),
    identityStrength: text('identity_strength'),
    /**
     * NOT NULL in the DATABASE only for the kinds that answer a customer line (0159 `agent_drafts_anchor_check`): the
     * reserved `followup` / `reminder` / `greeting` drafts of stage 8 answer none. Declared `.notNull()` until that
     * stage writes one, so no reader changes now.
     */
    anchorTgMessageId: bigint('anchor_tg_message_id', { mode: 'bigint' }).notNull(),
    anchorEditedAt: timestamp('anchor_edited_at', { withTimezone: true }),
    kind: text('kind').notNull().default('reply'),
    proposedBody: text('proposed_body'),
    finalBody: text('final_body'),
    glossUz: text('gloss_uz'),
    language: text('language'),
    category: text('category'),
    confidence: numeric('confidence', { precision: 3, scale: 2 }),
    nextStep: text('next_step'),
    policy: jsonb('policy').notNull().default({}),
    blocked: boolean('blocked').notNull().default(false),
    needsOwner: boolean('needs_owner').notNull().default(false),
    ownerQuestion: text('owner_question'),
    actions: jsonb('actions').notNull().default([]),
    citedMessageIds: jsonb('cited_message_ids').notNull().default([]),
    offerId: uuid('offer_id').references(() => calcOffers.id),
    status: text('status').notNull().default('pending'),
    actionStatus: text('action_status'),
    actionError: text('action_error'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** The one 30-minute reminder of an unanswered needs_owner question (his 14, final review K30). */
    ownerRemindedAt: timestamp('owner_reminded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // 0159: + the reserved `followup`, `reminder`, `greeting` (stage 8 / nobody), and the anchor rule beside them.
    check(
      'agent_drafts_kind_check',
      sql`${t.kind} IN ('reply', 'price', 'hand_back', 'followup', 'reminder', 'greeting')`,
    ),
    check(
      'agent_drafts_anchor_check',
      sql`${t.anchorTgMessageId} IS NOT NULL OR ${t.kind} IN ('followup', 'reminder', 'greeting')`,
    ),
    check(
      'agent_drafts_status_check',
      sql`${t.status} IN ('pending', 'editing', 'approved', 'rejected', 'superseded', 'expired', 'taken_over')`,
    ),
    check(
      'agent_drafts_action_check',
      sql`${t.actionStatus} IS NULL OR ${t.actionStatus} IN ('pending', 'done', 'failed')`,
    ),
    check(
      'agent_drafts_category_check',
      sql`${t.category} IS NULL OR ${t.category} IN ('greeting', 'status', 'faq', 'qualification', 'price', 'complaint', 'other')`,
    ),
    check('agent_drafts_language_check', sql`${t.language} IS NULL OR ${t.language} IN ${AGENT_LOCALE_SQL}`),
    check(
      'agent_drafts_confidence_check',
      sql`${t.confidence} IS NULL OR (${t.confidence} >= 0 AND ${t.confidence} <= 1)`,
    ),
    check('agent_drafts_decided_check', sql`(${t.decidedAt} IS NULL) = (${t.decidedBy} IS NULL)`),
    check(
      'agent_drafts_json_check',
      sql`jsonb_typeof(${t.policy}) = 'object' AND jsonb_typeof(${t.actions}) = 'array' AND jsonb_typeof(${t.citedMessageIds}) = 'array'`,
    ),
    uniqueIndex('agent_drafts_live_unique')
      .on(t.managerUserId, t.peerId)
      .where(sql`${t.status} IN ('pending', 'editing')`),
    index('agent_drafts_status_idx').on(t.status, t.createdAt),
  ],
);

/**
 * An approved reply on its way out — never tg_outbox (review regression-1): a
 * listener that predates this table cannot see the row, so it cannot send it.
 * `step` is where the send choreography stands (verify → read → typing → send).
 *
 * One row per PART of a turn since 0159 (stage 1b P1): UNIQUE (draft_id, part_no), and a later part is born
 * `parked` until the one before it is sent. `part_no`, `part_kind` and `block_ref` are SQL-ONLY this release — not
 * declared here, so a whole-row read by a listener ahead of or behind 0159 names exactly the columns it names
 * today; their readers go through `to_jsonb(row)` (NULL → part 1, prose) and their writers through raw SQL.
 */
export const agentOutbox = pgTable(
  'agent_outbox',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Several rows per draft since 0159 — the UNIQUE is (draft_id, part_no) in SQL, `agent_outbox_draft_part_key`. */
    draftId: uuid('draft_id')
      .notNull()
      .references(() => agentDrafts.id),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    clientId: uuid('client_id').references(() => clients.id),
    leadId: uuid('lead_id').references(() => leads.id),
    body: text('body').notNull(),
    /** Telegram's own dedup key, minted once: a resend after an unknown answer cannot become a second message. */
    randomId: bigint('random_id', { mode: 'bigint' }).notNull().unique(),
    replyToTgMessageId: bigint('reply_to_tg_message_id', { mode: 'bigint' }),
    /** NULL in the DATABASE only for the reserved `first` part (stage 8, 0159 `agent_outbox_answers_check`). */
    answersTgMessageId: bigint('answers_tg_message_id', { mode: 'bigint' }).notNull(),
    status: text('status').notNull().default('agent'),
    step: text('step').notNull().default('verify'),
    nextStepAt: timestamp('next_step_at', { withTimezone: true }).notNull().defaultNow(),
    typingCount: smallint('typing_count').notNull().default(0),
    readDone: boolean('read_done').notNull().default(false),
    queuedBy: uuid('queued_by')
      .notNull()
      .references(() => users.id),
    queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
    /** The night rule's hold (his Q14 ⭐): the approval's age counts from here. NULL = at once. */
    releaseAt: timestamp('release_at', { withTimezone: true }),
    stepClaimedAt: timestamp('step_claimed_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    tgMessageId: bigint('tg_message_id', { mode: 'bigint' }),
    lastError: text('last_error'),
  },
  (t) => [
    check('agent_outbox_owner_check', sql`${t.clientId} IS NOT NULL OR ${t.leadId} IS NOT NULL`),
    // The three part columns are SQL-only (above), so their rules are written with the raw column name.
    check(
      'agent_outbox_body_check',
      sql`(length(btrim(${t.body})) > 0 OR "part_kind" = 'file') AND length(${t.body}) <= 4000`,
    ),
    check('agent_outbox_answers_check', sql`${t.answersTgMessageId} IS NOT NULL OR "part_kind" = 'first'`),
    check('agent_outbox_part_no_check', sql`"part_no" BETWEEN 1 AND 9`),
    check('agent_outbox_part_kind_check', sql`"part_kind" IN ('prose', 'block', 'holding', 'file', 'first')`),
    check('agent_outbox_block_ref_check', sql`"block_ref" IS NULL OR jsonb_typeof("block_ref") = 'object'`),
    check(
      'agent_outbox_status_check',
      sql`${t.status} IN ('agent', 'sending', 'sent', 'failed', 'cancelled', 'unknown', 'expired', 'parked')`,
    ),
    check('agent_outbox_step_check', sql`${t.step} IN ('verify', 'read', 'typing', 'send')`),
    check('agent_outbox_sent_check', sql`(${t.status} = 'sent') = (${t.sentAt} IS NOT NULL)`),
    index('agent_outbox_queue_idx').on(t.managerUserId, t.status, t.nextStepAt),
    index('agent_outbox_message_idx').on(t.managerUserId, t.peerId, t.tgMessageId),
  ],
);

/**
 * What the agent may say as fact. A general fact is the company's; a client or
 * lead fact is that customer's alone and is never offered in another chat.
 * The trigram index is created in SQL (0138): drizzle has no gin_trgm_ops.
 */
export const kbFacts = pgTable(
  'kb_facts',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    scope: text('scope').notNull().default('general'),
    clientId: uuid('client_id').references(() => clients.id),
    leadId: uuid('lead_id').references(() => leads.id),
    kind: text('kind').notNull().default('fact'),
    question: text('question'),
    answer: text('answer').notNull(),
    locale: text('locale'),
    source: text('source').notNull(),
    sourceRef: jsonb('source_ref'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedBy: uuid('approved_by').references(() => users.id),
    usesCount: integer('uses_count').notNull().default(0),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('kb_facts_scope_check', sql`${t.scope} IN ('general', 'client', 'lead')`),
    check('kb_facts_general_check', sql`(${t.scope} = 'general') = (${t.clientId} IS NULL AND ${t.leadId} IS NULL)`),
    check('kb_facts_client_check', sql`(${t.scope} = 'client') = (${t.clientId} IS NOT NULL)`),
    check('kb_facts_lead_check', sql`(${t.scope} = 'lead') = (${t.leadId} IS NOT NULL)`),
    check('kb_facts_kind_check', sql`${t.kind} IN ('fact', 'policy', 'definition')`),
    check('kb_facts_source_check', sql`${t.source} IN ('owner', 'site', 'seed', 'manual')`),
    check('kb_facts_answer_check', sql`length(btrim(${t.answer})) > 0 AND length(${t.answer}) <= 2000`),
    check('kb_facts_locale_check', sql`${t.locale} IS NULL OR ${t.locale} IN ${AGENT_LOCALE_SQL}`),
    check(
      'kb_facts_approved_check',
      sql`(${t.approvedAt} IS NULL) = (${t.approvedBy} IS NULL) OR ${t.source} IN ('seed', 'site')`,
    ),
    index('kb_facts_owner_idx').on(t.scope, t.clientId, t.leadId).where(sql`${t.retiredAt} IS NULL`),
  ],
);

/** A calculation the agent sent to the VED queue, and the chat waiting on its answer. */
export const agentCalcLinks = pgTable(
  'agent_calc_links',
  {
    requestId: uuid('request_id')
      .primaryKey()
      .references(() => calcRequests.id),
    /** The chain's root (a correction is a new request, #923): an answer on any link of it reaches this chat. */
    rootRequestId: uuid('root_request_id')
      .notNull()
      .references(() => calcRequests.id),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    draftId: uuid('draft_id').references(() => agentDrafts.id),
    lastNotifiedKind: text('last_notified_kind'),
    lastNotifiedAt: timestamp('last_notified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('agent_calc_links_root_idx').on(t.rootRequestId),
    index('agent_calc_links_chat_idx').on(t.managerUserId, t.peerId),
  ],
);

/**
 * The account's pause and the flood wait Telegram ordered — persisted so a
 * restart cannot forget them (review ban-1/ban-2). Every connected account,
 * not only the agent's: a spam limit stops the CRM's own replies too.
 */
export const tgAccountGuard = pgTable(
  'tg_account_guard',
  {
    accountId: uuid('account_id')
      .primaryKey()
      .references(() => tgAccounts.id, { onDelete: 'cascade' }),
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    pauseReason: text('pause_reason'),
    pausedKind: text('paused_kind'),
    floodUntil: timestamp('flood_until', { withTimezone: true }),
    /** A listener that knows agent_outbox stamps this; the app refuses ✅ into a pump that will never send. */
    agentPumpAt: timestamp('agent_pump_at', { withTimezone: true }),
    caughtUpAt: timestamp('caught_up_at', { withTimezone: true }),
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
    clearedBy: uuid('cleared_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('tg_account_guard_pause_check', sql`(${t.pausedAt} IS NULL) = (${t.pausedKind} IS NULL)`),
    check(
      'tg_account_guard_kind_check',
      sql`${t.pausedKind} IS NULL OR ${t.pausedKind} IN ('peer_flood', 'restricted', 'frozen', 'flood_repeat', 'blocks')`,
    ),
  ],
);

/** Every flood wait Telegram ordered — slept through by gramjs, or raised to us. */
export const tgAccountFloods = pgTable(
  'tg_account_floods',
  {
    id: bigint('id', { mode: 'bigint' }).generatedAlwaysAsIdentity().primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => tgAccounts.id, { onDelete: 'cascade' }),
    method: text('method').notNull(),
    seconds: integer('seconds').notNull(),
    source: text('source').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('tg_account_floods_source_check', sql`${t.source} IN ('sleep', 'raise')`),
    check('tg_account_floods_seconds_check', sql`${t.seconds} >= 0`),
    index('tg_account_floods_recent_idx').on(t.accountId, t.at),
    uniqueIndex('tg_account_floods_once').on(t.accountId, t.method, t.at),
  ],
);

/** Facts about a stored message: deleted for both sides, or written by the customer's own auto-replier. */
export const tgMessageFlags = pgTable('tg_message_flags', {
  messageId: uuid('message_id')
    .primaryKey()
    .references(() => tgMessages.id, { onDelete: 'cascade' }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  autoSent: boolean('auto_sent').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** «Pull this one stranger's chat» — written by the app, done by the listener (the only Telegram connection). */
export const tgPeerPulls = pgTable(
  'tg_peer_pulls',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    doneAt: timestamp('done_at', { withTimezone: true }),
    storedCount: integer('stored_count'),
    error: text('error'),
  },
  (t) => [
    uniqueIndex('tg_peer_pulls_open_unique')
      .on(t.managerUserId, t.peerId)
      .where(sql`${t.doneAt} IS NULL`),
  ],
);

/**
 * «O'zi yuborish» (0145, docs/AI-SOTUVCHI.md §18.3, his answer of 2026-11-11) —
 * the singleton HIS press arms. A layer over shadow, never a mode: the agent
 * stays 'shadow' and an eligible reply goes by a machine press of the same ✅.
 * No proof cell and no holdback: his answer removed both.
 */
export const agentAutoConfig = pgTable(
  'agent_auto_config',
  {
    id: smallint('id').primaryKey().default(1),
    armedAt: timestamp('armed_at', { withTimezone: true }),
    armedBy: uuid('armed_by').references(() => users.id),
    /** The ⏸ window before a reply goes by itself (his Q3 ⭐ a: 2 minutes). */
    holdSec: integer('hold_sec').notNull().default(120),
    /** The auto layer's daily count — NULL = no cap (0148, his «7 chegara qoyma»); a number he types stays bounded. */
    perDay: integer('per_day'),
    maxChars: integer('max_chars').notNull().default(400),
    minConfidence: numeric('min_confidence', { precision: 3, scale: 2 }).notNull().default('0.80'),
    categories: text('categories').array().notNull().default(sql`'{greeting,qualification,faq,status}'`),
    disarmedAt: timestamp('disarmed_at', { withTimezone: true }),
    disarmReason: text('disarm_reason'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('agent_auto_config_singleton_check', sql`${t.id} = 1`),
    check('agent_auto_config_armed_check', sql`(${t.armedAt} IS NULL) = (${t.armedBy} IS NULL)`),
    check('agent_auto_config_hold_check', sql`${t.holdSec} BETWEEN 30 AND 600`),
    check('agent_auto_config_day_check', sql`${t.perDay} IS NULL OR ${t.perDay} BETWEEN 1 AND 1000`),
    check('agent_auto_config_chars_check', sql`${t.maxChars} BETWEEN 50 AND 1000`),
    check('agent_auto_config_confidence_check', sql`${t.minConfidence} >= 0.5 AND ${t.minConfidence} <= 1`),
    check(
      'agent_auto_config_categories_check',
      // 'price' since 0148 (spec §1.5) — the fifth box; 'calc' and 'calc_price' since 0149 (SPEC-P2-v2 §1.1, §2.3).
      // Admitted here, unticked in the stored row.
      sql`${t.categories} <@ ARRAY['greeting', 'qualification', 'faq', 'status', 'price', 'calc', 'calc_price']::text[] AND cardinality(${t.categories}) >= 1`,
    ),
  ],
);

/**
 * ONE row per reply draft the inbound run wrote while 0145 exists: the gate's
 * verdict with every reason it refused (the rehearsal record), and — for an
 * eligible one — the send state the minute sweep claims and presses. An
 * ineligible row has no state. It follows its draft.
 */
export const agentAutoVerdicts = pgTable(
  'agent_auto_verdicts',
  {
    draftId: uuid('draft_id')
      .primaryKey()
      .references(() => agentDrafts.id, { onDelete: 'cascade' }),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    eligible: boolean('eligible').notNull(),
    reasons: text('reasons').array().notNull().default(sql`'{}'`),
    category: text('category'),
    confidence: numeric('confidence', { precision: 3, scale: 2 }),
    /** `cardDigest` of the body and actions at scheduling — the press passes it, so an edited card refuses. */
    digest: text('digest'),
    state: text('state'),
    dueAt: timestamp('due_at', { withTimezone: true }),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    pressedAt: timestamp('pressed_at', { withTimezone: true }),
    stoppedAt: timestamp('stopped_at', { withTimezone: true }),
    stoppedBy: uuid('stopped_by').references(() => users.id),
    /** The press's refusal code(s), or why it stopped (`owner_send`, `pause`, `disarmed`, …). */
    outcome: text('outcome'),
    feedback: text('feedback'),
    feedbackAt: timestamp('feedback_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'agent_auto_verdicts_state_check',
      sql`${t.state} IS NULL OR ${t.state} IN ('waiting', 'pressing', 'pressed', 'stopped', 'refused', 'gone')`,
    ),
    check('agent_auto_verdicts_eligible_check', sql`(${t.state} IS NULL) = (NOT ${t.eligible})`),
    check('agent_auto_verdicts_due_check', sql`(${t.state} IS NULL) = (${t.dueAt} IS NULL)`),
    check('agent_auto_verdicts_confidence_check', sql`${t.confidence} IS NULL OR (${t.confidence} >= 0 AND ${t.confidence} <= 1)`),
    check('agent_auto_verdicts_feedback_check', sql`${t.feedback} IS NULL OR ${t.feedback} IN ('bad')`),
    check('agent_auto_verdicts_feedback_at_check', sql`(${t.feedback} IS NULL) = (${t.feedbackAt} IS NULL)`),
    check('agent_auto_verdicts_feedback_sent_check', sql`${t.feedback} IS NULL OR ${t.state} = 'pressed'`),
    index('agent_auto_verdicts_due_idx')
      .on(t.dueAt)
      .where(sql`${t.state} IN ('waiting', 'pressing')`),
    index('agent_auto_verdicts_chat_idx').on(t.managerUserId, t.peerId, t.createdAt.desc()),
    index('agent_auto_verdicts_pressed_idx')
      .on(t.pressedAt)
      .where(sql`${t.state} = 'pressed'`),
  ],
);

/** A chat the auto layer stays out of until `off_until` — his 👎, a «botmisiz?» after an auto reply. */
export const agentAutoChats = pgTable(
  'agent_auto_chats',
  {
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    offUntil: timestamp('off_until', { withTimezone: true }).notNull(),
    reason: text('reason').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.managerUserId, t.peerId] })],
);

/**
 * His lessons (0148, spec §3, his «hato qilgan joyini men aytib ketay va u ozi
 * organib boradgan bolsin»): an INSTRUCTION to every chat's prompt, never a
 * number source. Written in the bot it waits for his «✅ Saqlash»
 * (`confirmedAt` NULL — not in the prompt yet; `confirmToken` the one-time
 * token that press carries); the page's save confirms at once. It carries no
 * customer's details (refused at write), so it survives a chat's purge with
 * `draftId` NULL.
 */
export const agentLessons = pgTable(
  'agent_lessons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    text: text('text').notNull(),
    draftId: uuid('draft_id').references(() => agentDrafts.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    active: boolean('active').notNull().default(true),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    confirmToken: text('confirm_token'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('agent_lessons_text_check', sql`length(btrim(${t.text})) > 0 AND length(${t.text}) <= 500`),
    check('agent_lessons_token_check', sql`${t.confirmToken} IS NULL OR ${t.confirmedAt} IS NULL`),
    index('agent_lessons_prompt_idx')
      .on(t.createdAt.desc(), t.id.desc())
      .where(sql`${t.active} AND ${t.confirmedAt} IS NOT NULL`),
  ],
);

/**
 * The account-protection limits he may edit (0148, spec §5.2, his «4 hozircha
 * qolsin … o'zgartirish imkoni») and his ✅ on the China tariff (§1.6) — a
 * singleton SIDE table: a column on agent_config or agent_auto_config would be
 * a 42703 in every whole-row reader one migration behind. NULL = today's
 * constant; the bounds are the human queue's own (send-caps.ts says them).
 */
export const agentSendCaps = pgTable(
  'agent_send_caps',
  {
    id: smallint('id').primaryKey().default(1),
    dayCap: integer('day_cap'),
    hourCap: integer('hour_cap'),
    tariffConfirmedAt: timestamp('tariff_confirmed_at', { withTimezone: true }),
    /** The website table's `validThrough` whose 14-day notice was claimed — once per expiry (§1.6). */
    tariffNoticeFor: date('tariff_notice_for', { mode: 'string' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references(() => users.id),
  },
  (t) => [
    check('agent_send_caps_singleton_check', sql`${t.id} = 1`),
    check('agent_send_caps_day_check', sql`${t.dayCap} IS NULL OR ${t.dayCap} BETWEEN 1 AND 200`),
    check('agent_send_caps_hour_check', sql`${t.hourCap} IS NULL OR ${t.hourCap} BETWEEN 1 AND 100`),
  ],
);

/**
 * The offers the MACHINE wrote (0149, SPEC-P2-v2 §2.4a): one row per `calc_offers` row the after-sent step wrote
 * for a VED price the AI told the customer, inserted in the SAME short transaction as the offer. Commission is
 * never paid on it — the upsale's payable set excludes a marked offer after its per-request rank. It survives a
 * chat's purge with `draftId` NULL: the offer survives too, and an offer that lost its mark would become payable.
 */
export const agentOffers = pgTable(
  'agent_offers',
  {
    offerId: uuid('offer_id')
      .primaryKey()
      .references(() => calcOffers.id, { onDelete: 'cascade' }),
    requestId: uuid('request_id')
      .notNull()
      .references(() => calcRequests.id, { onDelete: 'cascade' }),
    draftId: uuid('draft_id').references(() => agentDrafts.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('agent_offers_draft_idx').on(t.draftId)],
);

/**
 * Which RETURNED request a «↩️ Ma'lumot to'ldiring» task is for (0149, fix pass 4): one row per task the VED's
 * «Qaytarish» opened, written beside it (calc/service `returnCalcRequest`). The hand-back loop asks it per request
 * (context `chatCalcChains.returnTaskOpen`) and closes through it (`closeReturnTasks`) — never by the card alone, which
 * may hold another job's task. A task with no row is no loop, and the machine never closes it.
 */
export const calcReturnTasks = pgTable(
  'calc_return_tasks',
  {
    taskId: uuid('task_id')
      .primaryKey()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    requestId: uuid('request_id')
      .notNull()
      .references(() => calcRequests.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('calc_return_tasks_request_idx').on(t.requestId)],
);

/**
 * WHO the machine tells, per topic (0151, stage 1a §3.2, design §11.2 «kim — tizimda tanlanadi»): picked on
 * /suhbatlar/ai, never written in code. `topic` is a shape, not an enum — a later stage adds a key to the code
 * registry (`agent/designations.ts` `AGENT_TOPICS`); a stored topic the registry does not know is read by nobody.
 * Read ONLY through `designated()` (alarms, with the fallback chain) and `designatedRows()` (doors, its own rows).
 */
export const agentDesignations = pgTable(
  'agent_designations',
  {
    topic: text('topic').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    rank: smallint('rank').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.topic, t.userId] }),
    check('agent_designations_topic_check', sql`${t.topic} ~ '^[a-z][a-z0-9_]{1,39}$'`),
    check('agent_designations_rank_check', sql`${t.rank} BETWEEN 1 AND 9`),
  ],
);

/**
 * A signal said once (0151, stage 1a §4.5, §4.3): the row IS the claim — an INSERT that the unique `dedupeKey`
 * turned away is a signal already sent. Keyed by the chat, so the purge takes it (`agent/purge.ts`); `leadId` /
 * `clientId` carry no FK on purpose (#285's shape).
 */
export const agentSignals = pgTable(
  'agent_signals',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    topic: text('topic').notNull(),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    leadId: uuid('lead_id'),
    clientId: uuid('client_id'),
    facts: jsonb('facts').notNull().default({}),
    dedupeKey: text('dedupe_key').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('agent_signals_chat_idx').on(t.managerUserId, t.peerId)],
);

/**
 * The evening sample (0151, his 9 a): at most ten of the day's replies the machine sent, each marked 👍 / 👎 by a
 * person — a mark always with its moment. Its drafts take it with them (CASCADE), and the purge names it.
 */
export const agentSamples = pgTable(
  'agent_samples',
  {
    day: date('day', { mode: 'string' }).notNull(),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => agentDrafts.id, { onDelete: 'cascade' }),
    managerUserId: uuid('manager_user_id').notNull(),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    pos: smallint('pos').notNull(),
    mark: text('mark'),
    markedBy: uuid('marked_by').references(() => users.id),
    markedAt: timestamp('marked_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.draftId] }),
    check('agent_samples_mark_check', sql`${t.mark} IS NULL OR ${t.mark} IN ('good', 'bad')`),
    check('agent_samples_marked_check', sql`(${t.mark} IS NULL) = (${t.markedAt} IS NULL)`),
    index('agent_samples_draft_idx').on(t.draftId),
  ],
);

/**
 * A question the machine puts to a PERSON, apart from the reply draft (0159, stage 1b P2): the draft goes on with a
 * holding line while the case waits for his answer, up to a week. `kind` is born wide — `act` (1c's act ledger may
 * point at one), `complaint` and `handover` RESERVED for stage 3a. `runId` is nullable and `dedupeKey` is the opener's
 * own key: a later stage opens a case from code with no run behind it. ONE open case per key per chat
 * (`agent_cases_open_unique`). `topic` is a designation topic (`agent/designations.ts` `AGENT_TOPICS`); 1b writes the
 * supervisor pair's. `clientId` / `leadId` carry no FK on purpose (#285's shape, as `agentSignals`). Written ONLY by
 * `agent/cases.ts`; purged with the chat (`agent/purge.ts`).
 */
export const agentCases = pgTable(
  'agent_cases',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    clientId: uuid('client_id'),
    leadId: uuid('lead_id'),
    kind: text('kind').notNull().default('question'),
    topic: text('topic').notNull(),
    status: text('status').notNull().default('open'),
    question: text('question').notNull(),
    anchorTgMessageId: bigint('anchor_tg_message_id', { mode: 'bigint' }).notNull(),
    /** The newest customer line the asking run READ (the stale-answer rule, as `AnswerMark.burstSeenAt`). */
    burstSeenAt: timestamp('burst_seen_at', { withTimezone: true }),
    runId: uuid('run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
    /** The draft that carried (or IS) this case's holding line — NULL while none was queued. */
    holdingDraftId: uuid('holding_draft_id').references(() => agentDrafts.id, { onDelete: 'set null' }),
    /** Why no holding line was written when it was asked (holding `HoldingRefusal`, `failed`) — null: one was, or nobody tried. */
    toldRefusal: text('told_refusal'),
    askedAt: timestamp('asked_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * The once-only claim of the case's SECOND call, as `agentDrafts.ownerRemindedAt` is a draft's: the deputy's copy
     * on a seat whose cards climb (escalate.ts, his 5 b), the half-hour reminder on any other account (his 14).
     */
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    /** The once-only claim of the case's card (`agent/case-card.ts`): the asking run, else the minute sweep — never both. */
    cardedAt: timestamp('carded_at', { withTimezone: true }),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    answeredBy: uuid('answered_by').references(() => users.id),
    answer: text('answer'),
    answerMessageId: bigint('answer_message_id', { mode: 'bigint' }),
    /**
     * The draft that takes the answer to the customer — set when the case moves `answered` → `relayed`, moved with a rewrite
     * of it. Kept when that reply was lost and the answer goes again (cases `takeRelayBack`), cleared when it is asked anew.
     */
    relayedDraftId: uuid('relayed_draft_id').references(() => agentDrafts.id, { onDelete: 'set null' }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    dedupeKey: text('dedupe_key').notNull(),
  },
  (t) => [
    check('agent_cases_kind_check', sql`${t.kind} IN ('question', 'act', 'complaint', 'handover')`),
    check('agent_cases_topic_check', sql`${t.topic} ~ '^[a-z][a-z0-9_]{1,39}$'`),
    check(
      'agent_cases_status_check',
      sql`${t.status} IN ('open', 'answered', 'relayed', 'closed', 'expired', 'cancelled')`,
    ),
    check('agent_cases_question_check', sql`length(btrim(${t.question})) > 0 AND length(${t.question}) <= 500`),
    check(
      'agent_cases_answer_check',
      sql`${t.answer} IS NULL OR (length(btrim(${t.answer})) > 0 AND length(${t.answer}) <= 4096)`,
    ),
    check('agent_cases_dedupe_check', sql`length(${t.dedupeKey}) BETWEEN 1 AND 200`),
    check('agent_cases_answered_check', sql`(${t.answeredAt} IS NULL) = (${t.answeredBy} IS NULL)`),
    check(
      'agent_cases_answered_status_check',
      sql`${t.status} NOT IN ('answered', 'relayed') OR ${t.answeredAt} IS NOT NULL`,
    ),
    check('agent_cases_closed_check', sql`${t.closedAt} IS NULL OR ${t.status} NOT IN ('open', 'answered')`),
    uniqueIndex('agent_cases_open_unique')
      .on(t.managerUserId, t.peerId, t.dedupeKey)
      .where(sql`${t.status} = 'open'`),
    index('agent_cases_chat_idx').on(t.managerUserId, t.peerId),
    index('agent_cases_status_idx').on(t.status, t.askedAt),
  ],
);

/**
 * The conversation's own record (0159, stage 1b P2 — «SUHBAT YOZUVI»): what the customer is after, what was CLAIMED
 * in the chat (text marked «mijoz aytgan» — never a source, never a tool input) and the next step. A side table keyed
 * by the chat: `agent_conversations` gains no column. The sale stage and promises are DERIVED from facts, never stored
 * here. `rev` moves on every write (compare-and-set for two runs of one chat). Written ONLY by `agent/record.ts`.
 */
export const agentConversationRecord = pgTable(
  'agent_conversation_record',
  {
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    goal: text('goal'),
    claims: jsonb('claims').notNull().default([]),
    nextStep: text('next_step'),
    nextStepAt: timestamp('next_step_at', { withTimezone: true }),
    rev: integer('rev').notNull().default(0),
    updatedRunId: uuid('updated_run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.managerUserId, t.peerId] }),
    check('agent_conversation_record_goal_check', sql`${t.goal} IS NULL OR length(${t.goal}) <= 300`),
    check('agent_conversation_record_next_check', sql`${t.nextStep} IS NULL OR length(${t.nextStep}) <= 300`),
    check('agent_conversation_record_claims_check', sql`jsonb_typeof(${t.claims}) = 'array'`),
    check('agent_conversation_record_rev_check', sql`${t.rev} >= 0`),
  ],
);

/**
 * The act ledger (0159, `agent/acts.ts`): every thing the machine DOES — asks a person, opens a code — with the
 * position it was done under and how it ended. `act` carries NO CHECK on purpose: the closed list is `ACTS` in code
 * (`tests/unit/agent-acts.test.ts`). `idemKey` makes a double tap one act. Written ONLY by `agent/acts.ts`.
 */
export const agentActs = pgTable(
  'agent_acts',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    act: text('act').notNull(),
    position: text('position').notNull(),
    status: text('status').notNull().default('asked'),
    idemKey: text('idem_key').notNull().unique(),
    input: jsonb('input').notNull().default({}),
    result: jsonb('result'),
    runId: uuid('run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
    caseId: uuid('case_id').references(() => agentCases.id, { onDelete: 'set null' }),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    doneAt: timestamp('done_at', { withTimezone: true }),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('agent_acts_position_check', sql`${t.position} IN ('ozi', 'nazoratda', 'sorab', 'odam')`),
    check(
      'agent_acts_status_check',
      sql`${t.status} IN ('asked', 'approved', 'done', 'refused', 'cancelled', 'failed')`,
    ),
    check('agent_acts_input_check', sql`jsonb_typeof(${t.input}) = 'object'`),
    check('agent_acts_result_check', sql`${t.result} IS NULL OR jsonb_typeof(${t.result}) = 'object'`),
    check('agent_acts_decided_check', sql`(${t.decidedAt} IS NULL) = (${t.decidedBy} IS NULL)`),
    check('agent_acts_done_check', sql`${t.status} <> 'done' OR ${t.doneAt} IS NOT NULL`),
    index('agent_acts_chat_idx').on(t.managerUserId, t.peerId),
    index('agent_acts_status_idx').on(t.status, t.createdAt),
  ],
);

/**
 * What the AI told a customer as a price (0164, stage 4): one row per figure per reply. ONE home — `agent/quotes.ts`
 * writes and reads it. The card pair is both or neither: a price told where no single card stands is remembered by the
 * chat. The once-index (draft, kind, request, figure) is an EXPRESSION index and lives in the migration alone.
 */
export const agentQuotes = pgTable(
  'agent_quotes',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    draftId: uuid('draft_id').references(() => agentDrafts.id, { onDelete: 'set null' }),
    outboxId: uuid('outbox_id'),
    kind: text('kind').$type<'table' | 'avia' | 'calc' | 'owner'>().notNull(),
    entityType: text('entity_type').$type<'lead' | 'deal'>(),
    entityId: uuid('entity_id'),
    requestId: uuid('request_id'),
    offerId: uuid('offer_id').references(() => calcOffers.id, { onDelete: 'set null' }),
    toldUsd: numeric('told_usd', { precision: 14, scale: 2 }).notNull(),
    rateUsd: numeric('rate_usd', { precision: 14, scale: 4 }),
    unit: text('unit').$type<'m3' | 'kg'>(),
    kg: numeric('kg', { precision: 12, scale: 3 }),
    m3: numeric('m3', { precision: 12, scale: 4 }),
    zone: text('zone'),
    originPlace: text('origin_place'),
    toldAt: timestamp('told_at', { withTimezone: true }).notNull(),
    validUntil: timestamp('valid_until', { withTimezone: true }).notNull(),
    status: text('status').$type<'told' | 'superseded' | 'honoured' | 'corrected' | 'withdrawn'>().notNull().default('told'),
    supersedesId: uuid('supersedes_id'),
    cardWritten: boolean('card_written').notNull().default(false),
    /** Why the price is not on the card, in the card's own words — null when it is, or nobody asked yet. */
    cardSkip: text('card_skip'),
    carrier: text('carrier').$type<'seat' | 'bot'>().notNull().default('seat'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('agent_quotes_kind_check', sql`${t.kind} IN ('table', 'avia', 'calc', 'owner')`),
    check(
      'agent_quotes_entity_check',
      sql`(${t.entityType} IS NULL) = (${t.entityId} IS NULL) AND (${t.entityType} IS NULL OR ${t.entityType} IN ('lead', 'deal'))`,
    ),
    check('agent_quotes_total_check', sql`${t.toldUsd} > 0 AND ${t.toldUsd} <> 'NaN'::numeric`),
    check('agent_quotes_unit_check', sql`${t.unit} IS NULL OR ${t.unit} IN ('m3', 'kg')`),
    check('agent_quotes_status_check', sql`${t.status} IN ('told', 'superseded', 'honoured', 'corrected', 'withdrawn')`),
    check('agent_quotes_carrier_check', sql`${t.carrier} IN ('seat', 'bot')`),
    index('agent_quotes_chat_idx').on(t.managerUserId, t.peerId, t.toldAt),
    index('agent_quotes_card_idx').on(t.entityType, t.entityId).where(sql`${t.entityId} IS NOT NULL`),
    index('agent_quotes_request_idx').on(t.requestId).where(sql`${t.requestId} IS NOT NULL`),
  ],
);

/**
 * A discount a customer asked for and what became of it (0170, stage 6) — ONE live answer per card, or per chat where
 * no single card stands. ONE home: `agent/concession.ts`. The room it came out of is never stored (law 4: the room is
 * the floor's shadow).
 */
export const agentConcessions = pgTable(
  'agent_concessions',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => agentQuotes.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').$type<'lead' | 'deal'>(),
    entityId: uuid('entity_id'),
    status: text('status').$type<'asked' | 'given' | 'refused' | 'expired'>().notNull(),
    /** The percents the card was drawn with («3,5»): a button means what it said the day it was drawn. */
    offeredPcts: text('offered_pcts'),
    givenPct: numeric('given_pct', { precision: 5, scale: 2 }),
    givenUsd: numeric('given_usd', { precision: 14, scale: 2 }),
    newTotalUsd: numeric('new_total_usd', { precision: 14, scale: 2 }),
    caseId: uuid('case_id'),
    /** The reply that said the new price. */
    draftId: uuid('draft_id'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('agent_concessions_status_check', sql`${t.status} IN ('asked', 'given', 'refused', 'expired')`),
    uniqueIndex('agent_concessions_card_idx')
      .on(t.entityType, t.entityId)
      .where(sql`${t.entityId} IS NOT NULL AND ${t.status} IN ('asked', 'given', 'refused')`),
    uniqueIndex('agent_concessions_chat_idx')
      .on(t.managerUserId, t.peerId)
      .where(sql`${t.entityId} IS NULL AND ${t.status} IN ('asked', 'given', 'refused')`),
    index('agent_concessions_peer_idx').on(t.managerUserId, t.peerId, t.createdAt),
    index('agent_concessions_case_idx').on(t.caseId).where(sql`${t.caseId} IS NOT NULL`),
  ],
);

/**
 * THE rights table of every stage (0159): what one act — or, from 3b, one right that is no act — may do alone, in four
 * positions (`ozi` O'zi · `nazoratda` Nazoratda · `sorab` So'rab · `odam` Faqat odam). Ships EMPTY: a missing row reads
 * `odam`, today's behaviour. A stored key is never renamed. ONE writer (`agent/acts.ts` `setActionRight`), audited.
 */
export const agentActionRights = pgTable(
  'agent_action_rights',
  {
    action: text('action').primaryKey(),
    position: text('position').notNull(),
    limits: jsonb('limits').notNull().default({}),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('agent_action_rights_action_check', sql`${t.action} ~ '^[a-z][a-z0-9_]{1,59}$'`),
    check('agent_action_rights_position_check', sql`${t.position} IN ('ozi', 'nazoratda', 'sorab', 'odam')`),
    check('agent_action_rights_limits_check', sql`jsonb_typeof(${t.limits}) = 'object'`),
  ],
);

/**
 * Who was ASKED about a case (0165, stage 3a — docs/ai-toliq/qurish/STAGE-3A.md §3.1): one row per person shown the
 * card. The delivery ledger (`notifyAfter` = a colleague's card waits for working time, his 4 a), the cap of open
 * questions a person may hold (`closedAt IS NULL`), and the colleague's own list. Written ONLY by `agent/routes.ts`.
 */
export const agentCaseRoutes = pgTable(
  'agent_case_routes',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    caseId: uuid('case_id')
      .notNull()
      .references(() => agentCases.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    step: text('step').notNull(),
    notifyAfter: timestamp('notify_after', { withTimezone: true }).notNull(),
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
    notificationId: uuid('notification_id'),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    taskId: uuid('task_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('agent_case_routes_step_check', sql`${t.step} IN ('first', 'climb', 'seller')`),
    check(
      'agent_case_routes_end_check',
      sql`(${t.answeredAt} IS NULL AND ${t.releasedAt} IS NULL) OR ${t.closedAt} IS NOT NULL`,
    ),
    check('agent_case_routes_one_end_check', sql`${t.answeredAt} IS NULL OR ${t.releasedAt} IS NULL`),
    uniqueIndex('agent_case_routes_person_unique').on(t.caseId, t.userId),
    index('agent_case_routes_open_idx').on(t.userId).where(sql`${t.closedAt} IS NULL`),
    index('agent_case_routes_due_idx').on(t.notifyAfter).where(sql`${t.notifiedAt} IS NULL AND ${t.closedAt} IS NULL`),
  ],
);

/**
 * Who took a chat from the machine and who gave it back (0165). `agent_conversations.human_until` stays the one fence
 * the run asks; this says WHOSE silence it is, and is purged with the chat. Written ONLY by `agent/takeover.ts`.
 */
export const agentTakeovers = pgTable(
  'agent_takeovers',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    caseId: uuid('case_id').references(() => agentCases.id, { onDelete: 'set null' }),
    takenBy: uuid('taken_by')
      .notNull()
      .references(() => users.id),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull(),
    until: timestamp('until', { withTimezone: true }).notNull(),
    askedAt: timestamp('asked_at', { withTimezone: true }),
    returnedBy: uuid('returned_by').references(() => users.id),
    returnedAt: timestamp('returned_at', { withTimezone: true }),
    returnNote: text('return_note'),
  },
  (t) => [
    check('agent_takeovers_returned_check', sql`(${t.returnedAt} IS NULL) = (${t.returnedBy} IS NULL)`),
    check('agent_takeovers_note_check', sql`${t.returnNote} IS NULL OR length(${t.returnNote}) <= 300`),
    index('agent_takeovers_chat_idx').on(t.managerUserId, t.peerId, t.takenAt.desc()),
    index('agent_takeovers_open_idx').on(t.until).where(sql`${t.returnedAt} IS NULL`),
  ],
);

/** «✅ Tekshirdim» on a signal (0165): it leaves the inbox for everybody. */
export const agentSignalAcks = pgTable('agent_signal_acks', {
  signalId: uuid('signal_id')
    .primaryKey()
    .references(() => agentSignals.id, { onDelete: 'cascade' }),
  ackedBy: uuid('acked_by')
    .notNull()
    .references(() => users.id),
  ackedAt: timestamp('acked_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * What the AI READ off a customer's file — one row per ATTACHMENT (0160, stage 2a): the memo («read once») and the
 * ledger of its cost, never `agent_runs` (those tokens and counts are the replies' day). `result` holds typed fields
 * alone (agent/read-file.ts `ReadingResult`) and `body` the words a run is shown; the file's raw text is stored
 * nowhere. A figure here is a guess until the customer types «ha» (`agentReadbacks`). Written ONLY by
 * `agent/read-store.ts`; purged with the chat.
 */
export const agentReadings = pgTable(
  'agent_readings',
  {
    attachmentId: uuid('attachment_id')
      .primaryKey()
      .references(() => attachments.id, { onDelete: 'cascade' }),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    tgMessageId: bigint('tg_message_id', { mode: 'bigint' }).notNull(),
    sense: text('sense').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('queued'),
    reason: text('reason'),
    reader: text('reader'),
    escalated: boolean('escalated').notNull().default(false),
    result: jsonb('result'),
    body: text('body'),
    durationSec: integer('duration_sec'),
    provider: text('provider'),
    model: text('model'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    billedSec: integer('billed_sec'),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }),
    /** The customer line the run that answers waits on, once a holding line said «ko'rib chiqyapman» about it. */
    wakeAnchorTgMessageId: bigint('wake_anchor_tg_message_id', { mode: 'bigint' }),
    feedback: text('feedback'),
    feedbackBy: uuid('feedback_by').references(() => users.id),
    feedbackAt: timestamp('feedback_at', { withTimezone: true }),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('agent_readings_sense_check', sql`${t.sense} IN ('read', 'heard')`),
    check('agent_readings_kind_check', sql`${t.kind} IN ('sheet', 'pdf', 'image', 'voice', 'audio', 'other')`),
    check('agent_readings_status_check', sql`${t.status} IN ('queued', 'reading', 'done', 'failed', 'skipped')`),
    check('agent_readings_reader_check', sql`${t.reader} IS NULL OR ${t.reader} IN ('table', 'fast', 'heavy', 'speech')`),
    check('agent_readings_body_check', sql`${t.body} IS NULL OR length(${t.body}) <= 4000`),
    check('agent_readings_feedback_check', sql`${t.feedback} IS NULL OR ${t.feedback} = 'bad'`),
    index('agent_readings_chat_idx').on(t.managerUserId, t.peerId, t.createdAt),
    index('agent_readings_day_idx')
      .on(t.claimedAt)
      .where(sql`${t.status} IN ('reading', 'done', 'failed') AND ${t.reader} IS DISTINCT FROM 'table'`),
  ],
);

/**
 * The «O'qiganim» block shown to a customer and their typed answer (0160, stage 2a): `sheet` is exactly what the block
 * printed, so a «ha» confirms what was SEEN and never a reading made since. One per draft. Whether it reached them is
 * its outbox part's own fact. Written ONLY by `agent/read-store.ts` and `createDraft`; purged with the chat.
 */
export const agentReadbacks = pgTable(
  'agent_readbacks',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => agentDrafts.id, { onDelete: 'cascade' }),
    sense: text('sense').notNull(),
    attachmentIds: uuid('attachment_ids').array().notNull(),
    sheet: jsonb('sheet').notNull(),
    sheetMd5: text('sheet_md5').notNull(),
    status: text('status').notNull().default('asked'),
    answerTgMessageId: bigint('answer_tg_message_id', { mode: 'bigint' }),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('agent_readbacks_sense_check', sql`${t.sense} IN ('read', 'heard')`),
    check('agent_readbacks_status_check', sql`${t.status} IN ('asked', 'confirmed', 'corrected', 'expired')`),
    check(
      'agent_readbacks_answer_check',
      sql`(${t.status} IN ('confirmed', 'corrected')) = (${t.answerTgMessageId} IS NOT NULL)`,
    ),
    unique('agent_readbacks_draft_unique').on(t.draftId),
    index('agent_readbacks_chat_idx').on(t.managerUserId, t.peerId, t.createdAt),
  ],
);

/**
 * One call of the SEPARATE checker (0162, stage 3b): a reply read beside the old rules (`shadow`), a case of the exam
 * (`exam`), and — RESERVED, nothing writes it yet — a reply it decides about (`live`). An exam row names its case and
 * no chat; every other row its draft and its chat, and goes with them. `version` is what the row is evidence OF: the
 * md5 of the checker's prompt, its answer's shape and the model tiers (`agent/reviewer-prompt.ts`).
 */
export const agentReviews = pgTable(
  'agent_reviews',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    kind: text('kind').notNull(),
    draftId: uuid('draft_id').references(() => agentDrafts.id, { onDelete: 'cascade' }),
    examCase: text('exam_case'),
    examRun: text('exam_run'),
    managerUserId: uuid('manager_user_id'),
    peerId: bigint('peer_id', { mode: 'bigint' }),
    digest: text('digest').notNull(),
    tier: text('tier').notNull(),
    version: text('version').notNull(),
    verdict: text('verdict').notNull(),
    classes: text('classes').array().notNull().default([]),
    note: text('note'),
    latencyMs: integer('latency_ms'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
    cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('agent_reviews_draft_idx').on(t.draftId).where(sql`${t.draftId} IS NOT NULL`),
    index('agent_reviews_created_idx').on(t.createdAt),
    index('agent_reviews_exam_idx').on(t.examRun).where(sql`${t.examRun} IS NOT NULL`),
  ],
);

/**
 * The old rules and the new checker side by side on one reply (0162): what each would have done, where they disagree,
 * and a person's word on who was right. It DECIDES nothing — it is the measurement the owner chooses by.
 */
export const agentGuardShadow = pgTable(
  'agent_guard_shadow',
  {
    draftId: uuid('draft_id')
      .primaryKey()
      .references(() => agentDrafts.id, { onDelete: 'cascade' }),
    managerUserId: uuid('manager_user_id').notNull(),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    old: jsonb('old').notNull(),
    neu: jsonb('neu').notNull(),
    disagree: text('disagree').notNull(),
    tierMax: text('tier_max').notNull(),
    readBy: uuid('read_by').references(() => users.id),
    readAt: timestamp('read_at', { withTimezone: true }),
    readMark: text('read_mark'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('agent_guard_shadow_open_idx')
      .on(t.createdAt)
      .where(sql`${t.disagree} <> 'none' AND ${t.readAt} IS NULL`),
  ],
);

/**
 * One right the machine USED by itself (0162): written with the send it belongs to, so «Nazoratda» has a list to
 * check and a mistake has a row to stand on. One per (draft, part, action). `actId` is RESERVED for rights that are
 * acts and no reply (1c, 3a).
 */
export const agentActionUses = pgTable(
  'agent_action_uses',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    action: text('action').notNull(),
    draftId: uuid('draft_id').references(() => agentDrafts.id, { onDelete: 'cascade' }),
    partNo: smallint('part_no').notNull().default(1),
    actId: uuid('act_id').references(() => agentActs.id, { onDelete: 'cascade' }),
    managerUserId: uuid('manager_user_id').notNull(),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    position: text('position').notNull(),
    releasedBy: text('released_by').notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }).notNull().defaultNow(),
    day: date('day', { mode: 'string' }).notNull(),
    seenBy: uuid('seen_by').references(() => users.id),
    seenAt: timestamp('seen_at', { withTimezone: true }),
    mistakeAt: timestamp('mistake_at', { withTimezone: true }),
    mistakeSource: text('mistake_source'),
    mistakeBy: uuid('mistake_by').references(() => users.id),
    mistakeNote: text('mistake_note'),
  },
  (t) => [
    unique('agent_action_uses_draft_key').on(t.draftId, t.partNo, t.action),
    index('agent_action_uses_day_idx').on(t.action, t.day),
    index('agent_action_uses_mistake_idx').on(t.action, t.mistakeAt).where(sql`${t.mistakeAt} IS NOT NULL`),
    index('agent_action_uses_unseen_idx').on(t.usedAt).where(sql`${t.position} = 'nazoratda' AND ${t.seenAt} IS NULL`),
  ],
);

/**
 * The AI's Telegram numbers (0161, STAGE-7-9.md §A3): which connected number is the RESERVE, a number's own ramp, and
 * what a person said about its trouble. No row = the main number with the config's own ramp. `state` is a person's
 * word, read only through `agent/account-state.ts`; `writeFirstOffUntil` is written and not yet read (nothing writes
 * first). Written ONLY by `agent/accounts.ts`.
 */
export const agentAccounts = pgTable(
  'agent_accounts',
  {
    managerUserId: uuid('manager_user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('main'),
    rampStartedAt: timestamp('ramp_started_at', { withTimezone: true }),
    rampPerDay: smallint('ramp_per_day').notNull().default(20),
    state: text('state'),
    stateSetBy: uuid('state_set_by').references(() => users.id, { onDelete: 'set null' }),
    stateSetAt: timestamp('state_set_at', { withTimezone: true }),
    writeFirstOffUntil: date('write_first_off_until'),
    phoneCheckedAt: timestamp('phone_checked_at', { withTimezone: true }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('agent_accounts_one_reserve').on(t.role).where(sql`${t.role} = 'reserve'`),
    check('agent_accounts_role_check', sql`${t.role} IN ('main', 'reserve', 'retired')`),
    check('agent_accounts_ramp_check', sql`${t.rampPerDay} BETWEEN 1 AND 80`),
    check('agent_accounts_state_check', sql`${t.state} IS NULL OR ${t.state} IN ('limited', 'frozen', 'banned')`),
    check('agent_accounts_state_dated_check', sql`${t.state} IS NULL OR ${t.stateSetAt} IS NOT NULL`),
  ],
);

/**
 * The Monday report AS IT WAS REPORTED (0163, stage 9 P2): one row per Tashkent week, keyed by its Monday. `facts` is an
 * `AgentKpi` (agent/kpi.ts) with the cost inside it — a reader without the company's money is handed it through
 * `withoutMoney`, never the row. `sentAt` is the claim.
 */
export const agentWeeklyReports = pgTable(
  'agent_weekly_reports',
  {
    week: date('week').primaryKey(),
    facts: jsonb('facts').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('agent_weekly_reports_monday', sql`extract(isodow FROM ${t.week}) = 1`)],
);

/**
 * What the AI knew when it wrote (0166, stage 9 P4): one row per distinct set of what shapes a reply. `parts` is a
 * digest per part (agent/versions.ts `VERSION_PARTS`); the only writer is `versionFor`, and a draft names the row in
 * its `policy.version`.
 */
export const agentVersions = pgTable(
  'agent_versions',
  {
    id: serial('id').primaryKey(),
    digest: text('digest').notNull(),
    parts: jsonb('parts').notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('agent_versions_digest_unique').on(t.digest)],
);

/**
 * A customer code the AI's number opened (0167, stage 5): what «✖ Bekor qilish» cancels, what the day's limit counts
 * and what the «yuksiz kod» question asks about. One row per client, written by `code-opens.ts` alone; `cancelledAt` is
 * the cancel's LAST write. Not keyed by a chat and not purged with one.
 */
export const agentCodeOpens = pgTable(
  'agent_code_opens',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    actId: uuid('act_id').references(() => agentActs.id, { onDelete: 'set null' }),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    clientCode: text('client_code').notNull(),
    leadId: uuid('lead_id'),
    dealId: uuid('deal_id'),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    openedBy: text('opened_by').$type<'machine' | 'tap'>().notNull(),
    proof: text('proof').$type<'phone' | 'contact' | 'cabinet' | 'none'>().notNull(),
    yesTgMessageId: bigint('yes_tg_message_id', { mode: 'number' }),
    shownAt: timestamp('shown_at', { withTimezone: true }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    cancelTold: boolean('cancel_told'),
    idleAskedAt: timestamp('idle_asked_at', { withTimezone: true }),
    idleKeptAt: timestamp('idle_kept_at', { withTimezone: true }),
    expectedArrivalId: uuid('expected_arrival_id'),
  },
  (t) => [
    uniqueIndex('agent_code_opens_client').on(t.clientId),
    index('agent_code_opens_opened').on(t.openedAt),
    check('agent_code_opens_opened_by_check', sql`${t.openedBy} IN ('machine', 'tap')`),
    check('agent_code_opens_proof_check', sql`${t.proof} IN ('phone', 'contact', 'cabinet', 'none')`),
    check('agent_code_opens_cancelled_check', sql`(${t.cancelledAt} IS NULL) = (${t.cancelledBy} IS NULL)`),
    check('agent_code_opens_reason_check', sql`${t.cancelledAt} IS NULL OR ${t.cancelReason} IS NOT NULL`),
  ],
);

/**
 * Who must not be written to unasked (0168, stage 8 P1). Keyed by the PERSON: a Telegram user id is the same number on
 * the AI's account, on a reserve and in the company bot. Read and written ONLY through
 * `platform/clients/contact-stops.ts`.
 */
export const agentContactStops = pgTable(
  'agent_contact_stops',
  {
    tgUserId: bigint('tg_user_id', { mode: 'bigint' }).notNull(),
    /** `all` — nothing unasked, ever; `greetings` — no congratulations, the rest goes on. */
    scope: text('scope').notNull(),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    source: text('source').notNull(),
    said: text('said'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    liftedBy: uuid('lifted_by').references(() => users.id, { onDelete: 'set null' }),
    liftedAt: timestamp('lifted_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.tgUserId, t.scope] }),
    index('agent_contact_stops_live_idx').on(t.createdAt.desc()).where(sql`${t.liftedAt} IS NULL`),
    check('agent_contact_stops_scope_check', sql`${t.scope} IN ('all', 'greetings')`),
    check('agent_contact_stops_source_check', sql`${t.source} IN ('words', 'block', 'button', 'person')`),
    check('agent_contact_stops_said_check', sql`${t.said} IS NULL OR char_length(${t.said}) <= 200`),
    check('agent_contact_stops_lift_check', sql`${t.liftedBy} IS NULL OR ${t.liftedAt} IS NOT NULL`),
  ],
);

/** A text a person approved ONCE and the system sends by itself (0168, stage 8 P3). No row = nothing is sent. */
export const agentCampaigns = pgTable(
  'agent_campaigns',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    rule: jsonb('rule').notNull().default({}),
    /** Language → the approved sentence. */
    botTexts: jsonb('bot_texts').$type<Record<string, string>>().notNull(),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'restrict' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    pauseReason: text('pause_reason'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('agent_campaigns_one_friday').on(t.kind).where(sql`${t.kind} = 'friday'`),
    check('agent_campaigns_kind_check', sql`${t.kind} IN ('friday', 'custom')`),
    check('agent_campaigns_approved_check', sql`(${t.approvedBy} IS NULL) = (${t.approvedAt} IS NULL)`),
    check('agent_campaigns_paused_check', sql`${t.pauseReason} IS NULL OR ${t.pausedAt} IS NOT NULL`),
  ],
);

/**
 * What the system will write FIRST, and to whom (0168, stage 8). The row is the claim: one greeting per person per day
 * and per month. Today only the bot's greeting is planned (`agent/friday.ts`); the AI's own number (`seat`) waits for
 * the new guard, and its rows must name the customer's line they stand on.
 */
export const agentFirstPlans = pgTable(
  'agent_first_plans',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull(),
    step: smallint('step'),
    carrier: text('carrier').notNull(),
    tgUserId: bigint('tg_user_id', { mode: 'bigint' }).notNull(),
    managerUserId: uuid('manager_user_id').references(() => users.id, { onDelete: 'cascade' }),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    quoteId: uuid('quote_id').references(() => agentQuotes.id, { onDelete: 'cascade' }),
    campaignId: uuid('campaign_id').references(() => agentCampaigns.id, { onDelete: 'restrict' }),
    anchorTgMessageId: bigint('anchor_tg_message_id', { mode: 'bigint' }),
    day: date('day').notNull(),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    month: date('month').notNull(),
    status: text('status').notNull().default('planned'),
    skipReason: text('skip_reason'),
    draftId: uuid('draft_id').references(() => agentDrafts.id, { onDelete: 'cascade' }),
    broadcastId: uuid('broadcast_id').references(() => broadcasts.id, { onDelete: 'set null' }),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('agent_first_plans_draft_idx').on(t.draftId).where(sql`${t.draftId} IS NOT NULL`),
    uniqueIndex('agent_first_plans_quote_step_idx').on(t.quoteId, t.step).where(sql`${t.quoteId} IS NOT NULL`),
    uniqueIndex('agent_first_plans_greeting_day_idx').on(t.tgUserId, t.day).where(sql`${t.kind} = 'greeting'`),
    uniqueIndex('agent_first_plans_greeting_month_idx')
      .on(t.tgUserId, t.month)
      .where(sql`${t.kind} = 'greeting' AND ${t.status} NOT IN ('skipped', 'cancelled')`),
    index('agent_first_plans_due_idx').on(t.dueAt).where(sql`${t.status} = 'planned'`),
    index('agent_first_plans_broadcast_idx').on(t.broadcastId).where(sql`${t.broadcastId} IS NOT NULL`),
    check('agent_first_plans_kind_check', sql`${t.kind} IN ('quote_reminder', 'greeting')`),
    check('agent_first_plans_carrier_check', sql`${t.carrier} IN ('seat', 'bot')`),
    check(
      'agent_first_plans_status_check',
      sql`${t.status} IN ('planned', 'drafted', 'sent', 'skipped', 'cancelled', 'failed')`,
    ),
    check('agent_first_plans_whose_check', sql`${t.clientId} IS NOT NULL OR ${t.leadId} IS NOT NULL`),
    check(
      'agent_first_plans_quote_check',
      sql`${t.kind} <> 'quote_reminder' OR (${t.quoteId} IS NOT NULL AND ${t.step} IS NOT NULL)`,
    ),
    check('agent_first_plans_campaign_check', sql`${t.kind} <> 'greeting' OR ${t.campaignId} IS NOT NULL`),
    check(
      'agent_first_plans_wrote_check',
      sql`${t.carrier} = 'bot' OR (${t.anchorTgMessageId} IS NOT NULL AND ${t.managerUserId} IS NOT NULL)`,
    ),
    check('agent_first_plans_month_check', sql`${t.month} = date_trunc('month', ${t.day}::timestamp)::date`),
  ],
);

/**
 * One version of a READY TEXT in one language (0171, stage 3b): the code's template or a fact's translation, and who
 * approved it. The code renders it; a text nobody approved, or whose source changed since, never goes by itself.
 */
export const agentBlockTexts = pgTable(
  'agent_block_texts',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    kind: text('kind').notNull(),
    factId: uuid('fact_id').references(() => kbFacts.id, { onDelete: 'cascade' }),
    locale: text('locale').notNull(),
    body: text('body').notNull(),
    bodyMd5: text('body_md5').notNull(),
    sourceMd5: text('source_md5').notNull(),
    backUz: text('back_uz'),
    madeBy: text('made_by').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // NULLS NOT DISTINCT in the database: one live text per (kind, no fact, language) too.
  (t) => [uniqueIndex('agent_block_texts_live_unique').on(t.kind, t.factId, t.locale).where(sql`${t.retiredAt} IS NULL`)],
);

/** The manifest (0171): every ready text a stored reply carries, with the values the code filled in. */
export const agentTurnBlocks = pgTable(
  'agent_turn_blocks',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => agentDrafts.id, { onDelete: 'cascade' }),
    partNo: smallint('part_no').notNull(),
    seq: smallint('seq').notNull(),
    managerUserId: uuid('manager_user_id').notNull(),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    clientId: uuid('client_id'),
    kind: text('kind').notNull(),
    tool: text('tool').notNull(),
    locale: text('locale').notNull(),
    value: jsonb('value').notNull(),
    rendered: text('rendered').notNull(),
    renderedMd5: text('rendered_md5').notNull(),
    textId: uuid('text_id').references(() => agentBlockTexts.id, { onDelete: 'set null' }),
    sourceTable: text('source_table'),
    sourceId: text('source_id'),
    sourceRev: text('source_rev'),
    road: text('road'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('agent_turn_blocks_place_unique').on(t.draftId, t.partNo, t.seq),
    index('agent_turn_blocks_chat_idx').on(t.managerUserId, t.peerId, t.createdAt),
  ],
);

/** Truck or flight, in the customer's own typed words (0171) — one row per chat, written only by `agent/road.ts`. */
export const agentChatRoads = pgTable(
  'agent_chat_roads',
  {
    managerUserId: uuid('manager_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    peerId: bigint('peer_id', { mode: 'bigint' }).notNull(),
    road: text('road'),
    status: text('status').notNull().default('unknown'),
    askedDraftId: uuid('asked_draft_id').references(() => agentDrafts.id, { onDelete: 'set null' }),
    askedAt: timestamp('asked_at', { withTimezone: true }),
    confirmedTgMessageId: bigint('confirmed_tg_message_id', { mode: 'bigint' }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    airSpokenTgMessageId: bigint('air_spoken_tg_message_id', { mode: 'bigint' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'agent_chat_roads_pk', columns: [t.managerUserId, t.peerId] })],
);

/**
 * A right the MACHINE moved down (0171): from where, on what evidence, and who gave it back. `hadChoice` false = the
 * right stood where the list puts it and nobody had chosen, so giving it back removes the stored row.
 */
export const agentActionSteps = pgTable(
  'agent_action_steps',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    action: text('action').notNull(),
    fromPosition: text('from_position').notNull(),
    hadChoice: boolean('had_choice').notNull(),
    toPosition: text('to_position').notNull(),
    reason: text('reason').notNull(),
    evidence: jsonb('evidence').notNull().default([]),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    restoredBy: uuid('restored_by').references(() => users.id),
    restoredAt: timestamp('restored_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('agent_action_steps_open_unique').on(t.action).where(sql`${t.restoredAt} IS NULL`)],
);

/** The nightly comparison of one SENT message with what is stored (0171) — one row per message, text and question. */
export const agentFactChecks = pgTable(
  'agent_fact_checks',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    day: date('day', { mode: 'string' }).notNull(),
    outboxId: uuid('outbox_id')
      .notNull()
      .references(() => agentOutbox.id, { onDelete: 'cascade' }),
    blockId: uuid('block_id').references(() => agentTurnBlocks.id, { onDelete: 'cascade' }),
    checkName: text('check_name').notNull(),
    action: text('action'),
    ok: boolean('ok').notNull(),
    detail: jsonb('detail').notNull().default({}),
    seenBy: uuid('seen_by').references(() => users.id),
    seenAt: timestamp('seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('agent_fact_checks_once_unique').on(t.outboxId, t.blockId, t.checkName).nullsNotDistinct(),
    index('agent_fact_checks_day_idx').on(t.day),
    index('agent_fact_checks_open_idx').on(t.createdAt).where(sql`NOT ${t.ok} AND ${t.seenAt} IS NULL`),
  ],
);
