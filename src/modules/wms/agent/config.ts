import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentAutoConfig, agentAutoVerdicts, agentConfig, agentDrafts, agentOutbox, tgAccounts, users } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { canLogInSql } from '../../platform/users/login';
import type { ForcedOffReason } from './forced-off';
import { draftsOf, loneHoldingSql, onePerDraft, OUTBOX_WAITING } from './outbox-parts';

/**
 * Whether the AI sotuvchi runs, from whose account, and who may say so.
 *
 * His answer 15 and review leak-5: a message leaves a personal account only by
 * its HOLDER. So switching the agent on is the holder's alone — the person
 * whose Telegram it will speak from — while «off» is open to the holder and to
 * any super_admin (an off switch must never wait for one person). Choosing
 * that account is a super_admin's, and only among people who hold a live
 * Telegram connection here.
 *
 * Phase 1 is SHADOW only (§17.1): every reply waits for his ✅. `auto` is in
 * the 0138 CHECK for the phase that earns it, and refused by every writer.
 */

export type AgentMode = 'off' | 'shadow';

export interface AgentConfig {
  mode: AgentMode;
  ownerUserId: string | null;
  sessionExclusiveAt: Date | null;
  humanPauseMin: number;
  dailyDraftCap: number;
  dailyTokenCap: number;
  startedAt: Date | null;
  styleGuide: string | null;
  styleGuideProposed: string | null;
  styleApprovedAt: Date | null;
  /** His avia rate, $/kg (§17.14, «kg uchun 17$»); null = avia is not quoted. */
  aviaUsdPerKg: number | null;
  aviaRateSetAt: Date | null;
  aviaRateSetBy: string | null;
  updatedAt: Date;
}

let ready = false;

/**
 * Does 0138 exist? Caches TRUE only (the `redeliveryReady` idiom): on deploy
 * morning the code is up before the migration lands, and every agent reader
 * asks this first so a «no» is today's behaviour, never a 42P01.
 */
export async function agentTablesReady(): Promise<boolean> {
  if (ready) return true;
  try {
    const rows = await db.execute<{ ok: boolean }>(sql`
      SELECT to_regclass('public.agent_config') IS NOT NULL
         AND to_regclass('public.agent_outbox') IS NOT NULL
         AND to_regclass('public.tg_account_guard') IS NOT NULL AS ok`);
    ready = rows[0]?.ok === true;
  } catch (err) {
    logger.warn({ err }, '[agent] tables not checked');
    return false;
  }
  return ready;
}

/** Tests: a server one migration behind, as far as this process knows. */
export function __forgetAgentReady(): void {
  ready = false;
}

let autoReady = false;
let autoBehind = false;

/**
 * Does 0145 exist — «o'zi yuborish» (docs/AI-SOTUVCHI.md §18.3)? Cached TRUE
 * only, like `agentTablesReady`. EVERY reader and writer of the auto layer
 * asks it first: one migration behind there are no verdict rows, every card is
 * the ordinary card, and the layer's doors answer «yangilanmagan».
 */
export async function agentAutoReady(): Promise<boolean> {
  if (autoBehind) return false;
  if (autoReady) return true;
  if (!(await agentTablesReady())) return false;
  try {
    const rows = await db.execute<{ ok: boolean }>(sql`
      SELECT to_regclass('public.agent_auto_config') IS NOT NULL
         AND to_regclass('public.agent_auto_verdicts') IS NOT NULL
         AND to_regclass('public.agent_auto_chats') IS NOT NULL AS ok`);
    autoReady = rows[0]?.ok === true;
  } catch (err) {
    logger.warn({ err }, '[agent] auto tables not checked');
    return false;
  }
  return autoReady;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentAutoReady(): void {
  autoReady = false;
  autoBehind = false;
}

/**
 * Tests: a server one migration behind 0145 — the probe answers «no» until
 * forgotten. The other processes on the shared database still see the
 * tables; dropping them in a rolled-back transaction would hide them from
 * nobody but that one connection.
 */
export function __pretendAgentAutoBehind(): void {
  autoBehind = true;
  autoReady = false;
}

let fullP1Ready = false;
let fullP1Behind = false;

/**
 * Does 0148 exist — the full AI seller's part 1 (spec SPEC-P1-v2 §6)? Its two side tables, and the two widened
 * CHECKs of `agent_auto_config` (the categories admit `price`, `per_day` admits NULL): a server whose tables are
 * there but whose CHECKs are not would refuse the very writes this asks for. Cached TRUE only (the
 * `agentAutoReady` idiom). Every 0148 writer and reader asks it first: one migration behind, the caps read as
 * today's constants, a write of `price` or of no daily count is refused in words, and the prompt has no lessons.
 */
export async function agentFullP1Ready(): Promise<boolean> {
  if (fullP1Behind) return false;
  if (fullP1Ready) return true;
  if (!(await agentAutoReady())) return false;
  try {
    const rows = await db.execute<{ ok: boolean }>(sql`
      SELECT to_regclass('public.agent_lessons') IS NOT NULL
         AND to_regclass('public.agent_send_caps') IS NOT NULL
         AND coalesce((SELECT pg_get_constraintdef(oid) LIKE '%''price''%' FROM pg_constraint
                        WHERE conname = 'agent_auto_config_categories_check'
                          AND conrelid = 'public.agent_auto_config'::regclass), false)
         AND coalesce((SELECT pg_get_constraintdef(oid) LIKE '%IS NULL%' FROM pg_constraint
                        WHERE conname = 'agent_auto_config_day_check'
                          AND conrelid = 'public.agent_auto_config'::regclass), false) AS ok`);
    fullP1Ready = rows[0]?.ok === true;
  } catch (err) {
    logger.warn({ err }, '[agent] 0148 not checked');
    return false;
  }
  return fullP1Ready;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentFullP1Ready(): void {
  fullP1Ready = false;
  fullP1Behind = false;
}

/**
 * Tests: a server one migration behind 0148 — the probe answers «no» until forgotten (the `__pretendAgentAutoBehind`
 * idiom: the shared database still has the tables for every other process).
 */
export function __pretendAgentFullP1Behind(): void {
  fullP1Behind = true;
  fullP1Ready = false;
}

let fullP2Ready = false;
let fullP2Behind = false;

/**
 * Does 0149 exist — the full AI seller's part 2 (SPEC-P2-v2 §4.2)? The side table of the machine's offers, and the
 * categories CHECK that admits `calc` and `calc_price`: a server whose table is there but whose CHECK is not would
 * refuse the very ticks this asks for. Cached TRUE only (the `agentFullP1Ready` idiom). Asked by `setAutoCategories`
 * (ticking either box one migration behind is refused in words), the offer step's writer and the four
 * `payableOffersSql` consumers; everything else part 2 keeps lives in settings rows and tables that always exist.
 * And the ↩️ task's request (`calc_return_tasks`, fix pass 4): its writer (`returnCalcRequest`) and its two readers (the
 * hand-back loop's `returnTaskOpen`, `closeReturnTasks`) — one migration behind, no task is bound and no loop is taken.
 */
export async function agentFullP2Ready(): Promise<boolean> {
  if (fullP2Behind) return false;
  if (fullP2Ready) return true;
  if (!(await agentFullP1Ready())) return false;
  try {
    const rows = await db.execute<{ ok: boolean }>(sql`
      SELECT to_regclass('public.agent_offers') IS NOT NULL
         AND to_regclass('public.calc_return_tasks') IS NOT NULL
         AND coalesce((SELECT pg_get_constraintdef(oid) LIKE '%''calc''%' AND pg_get_constraintdef(oid) LIKE '%''calc_price''%'
                         FROM pg_constraint
                        WHERE conname = 'agent_auto_config_categories_check'
                          AND conrelid = 'public.agent_auto_config'::regclass), false) AS ok`);
    fullP2Ready = rows[0]?.ok === true;
  } catch (err) {
    logger.warn({ err }, '[agent] 0149 not checked');
    return false;
  }
  return fullP2Ready;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentFullP2Ready(): void {
  fullP2Ready = false;
  fullP2Behind = false;
}

/** Tests: a server one migration behind 0149 — the probe answers «no» until forgotten (the P1 idiom). */
export function __pretendAgentFullP2Behind(): void {
  fullP2Behind = true;
  fullP2Ready = false;
}

let toliq1aReady = false;
let toliq1aBehind = false;

/** 0151's three tables, as one question — asked by the cached probe and by `agentToliq1aReadyOn`. */
const toliq1aTablesSql = () => sql`
  SELECT to_regclass('public.agent_designations') IS NOT NULL
     AND to_regclass('public.agent_signals') IS NOT NULL
     AND to_regclass('public.agent_samples') IS NOT NULL AS ok`;

/**
 * Does 0151 exist — the full AI seller's stage 1a (docs/ai-toliq/qurish/STAGE-0-1A.md §3.1)? Its three tables:
 * who is told (`agent_designations`), what was said once (`agent_signals`), the evening sample (`agent_samples`).
 * Cached TRUE only (the `agentFullP2Ready` idiom). One migration behind, `designated()` answers its last fallback,
 * `designatedRows()` answers `[]`, no signal is claimed, no sample is written and the page draws neither new
 * section — everything else of 1a is code and settings and works without it.
 */
export async function agentToliq1aReady(): Promise<boolean> {
  if (toliq1aBehind) return false;
  if (toliq1aReady) return true;
  if (!(await agentFullP2Ready())) return false;
  try {
    return await agentToliq1aReadyOn(db);
  } catch (err) {
    logger.warn({ err }, '[agent] 0151 not checked');
    return false;
  }
}

/**
 * The same answer on the CALLER's handle, for a reader that may stand inside a transaction (`designatedRows`, a
 * door of a later stage): the cached probe reaches the pool, and a pooled call inside a transaction is #714's
 * freeze (`tests/unit/tx-pool.test.ts`). `to_regclass` never raises, so asking it inside a transaction aborts
 * nothing. Honours the cache and the tests' pretence like the probe does.
 */
export async function agentToliq1aReadyOn(handle: Db | Tx): Promise<boolean> {
  if (toliq1aBehind) return false;
  if (toliq1aReady) return true;
  const rows = await handle.execute<{ ok: boolean }>(toliq1aTablesSql());
  toliq1aReady = [...rows][0]?.ok === true;
  return toliq1aReady;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentToliq1aReady(): void {
  toliq1aReady = false;
  toliq1aBehind = false;
}

/** Tests: a server one migration behind 0151 — the probe answers «no» until forgotten (the P1 idiom). */
export function __pretendAgentToliq1aBehind(): void {
  toliq1aBehind = true;
  toliq1aReady = false;
}

let engineReady = false;
let engineBehind = false;

/**
 * 0159's two marks, as one question: the case table, and the outbox's part number (a SQL-only column — the
 * listener reads it through `to_jsonb`, so its presence is the one thing that says «a draft may be several rows»).
 */
const engineSql = () => sql`
  SELECT to_regclass('public.agent_cases') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_attribute
                  WHERE attrelid = to_regclass('public.agent_outbox')
                    AND attname = 'part_no'
                    AND NOT attisdropped) AS ok`;

/**
 * Does 0159 exist — stage 1b «Suhbatni yuritish» (docs/ai-toliq/qurish/STAGE-1B-1C.md §3.3)? Cached TRUE only (the
 * idiom of the probes above), and chained after 0151's: a server that has the engine has the designations it reads
 * the pair from. Behind: the `ask_owner` tool is not offered and the prompt keeps the old question rules, a turn is
 * ONE part, a card goes to the holder alone, no holding line is queued, and every writer of the new tables answers
 * `server_behind` in words.
 */
export async function agentEngineReady(): Promise<boolean> {
  if (engineBehind) return false;
  if (engineReady) return true;
  if (!(await agentToliq1aReady())) return false;
  try {
    return await agentEngineReadyOn(db);
  } catch (err) {
    logger.warn({ err }, '[agent] 0159 not checked');
    return false;
  }
}

/**
 * The same answer on the CALLER's handle — for a writer or a door that stands inside a transaction (the card's
 * recipients inside `createDraft`, the case writer): a pooled probe there is #714's freeze. `to_regclass` and a
 * `pg_attribute` read never raise, so asking inside a transaction aborts nothing. Chained after 0151's handle form,
 * and honours the cache and the tests' pretence like the probe does.
 */
export async function agentEngineReadyOn(handle: Db | Tx): Promise<boolean> {
  if (engineBehind) return false;
  if (engineReady) return true;
  if (!(await agentToliq1aReadyOn(handle))) return false;
  const rows = await handle.execute<{ ok: boolean }>(engineSql());
  engineReady = [...rows][0]?.ok === true;
  return engineReady;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentEngineReady(): void {
  engineReady = false;
  engineBehind = false;
}

/** Tests: a server one migration behind 0159 — the probe answers «no» until forgotten (the P1 idiom). */
export function __pretendAgentEngineBehind(): void {
  engineBehind = true;
  engineReady = false;
}

let inboxReady = false;
let inboxBehind = false;

const inboxSql = () => sql`
  SELECT to_regclass('public.agent_case_routes') IS NOT NULL
     AND to_regclass('public.agent_takeovers') IS NOT NULL
     AND to_regclass('public.agent_signal_acks') IS NOT NULL AS ok`;

/**
 * Does stage 3a's migration (`agent_inbox`) exist — the routes, the take-over ledger, the signals' «checked»
 * (docs/ai-toliq/qurish/STAGE-3A.md §3.1)? Cached TRUE only, chained after 0159's. Behind: every question goes to the
 * «rahbar va o'rinbosar» pair as in 1b, `hand_over` is not offered, a take-over writes no ledger row.
 */
export async function agentInboxReady(): Promise<boolean> {
  if (inboxBehind) return false;
  if (inboxReady) return true;
  if (!(await agentEngineReady())) return false;
  try {
    return await agentInboxReadyOn(db);
  } catch (err) {
    logger.warn({ err }, '[agent] agent_inbox not checked');
    return false;
  }
}

/** The same answer on the CALLER's handle — inside a transaction a pooled probe is #714's freeze. */
export async function agentInboxReadyOn(handle: Db | Tx): Promise<boolean> {
  if (inboxBehind) return false;
  if (inboxReady) return true;
  if (!(await agentEngineReadyOn(handle))) return false;
  const rows = await handle.execute<{ ok: boolean }>(inboxSql());
  inboxReady = [...rows][0]?.ok === true;
  return inboxReady;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentInboxReady(): void {
  inboxReady = false;
  inboxBehind = false;
}

/** Tests: a server one migration behind — the probe answers «no» until forgotten. */
export function __pretendAgentInboxBehind(): void {
  inboxBehind = true;
  inboxReady = false;
}

let closingReady = false;
let closingBehind = false;

const closingSql = () => sql`SELECT to_regclass('public.agent_code_opens') IS NOT NULL AS ok`;

/**
 * Does stage 5's migration (`agent_closing`) exist — the codes the AI's number opened (STAGE-4-6.md §5.2)? Cached TRUE
 * only, chained after 0159's. Behind: `nazoratda` on `open_code` reads as `sorab`, no «✖» is drawn, no quiet code asked.
 */
export async function agentClosingReady(): Promise<boolean> {
  if (closingBehind) return false;
  if (closingReady) return true;
  if (!(await agentEngineReady())) return false;
  try {
    return await agentClosingReadyOn(db);
  } catch (err) {
    logger.warn({ err }, '[agent] agent_closing not checked');
    return false;
  }
}

/** The same answer on the CALLER's handle — inside a transaction a pooled probe is #714's freeze. */
export async function agentClosingReadyOn(handle: Db | Tx): Promise<boolean> {
  if (closingBehind) return false;
  if (closingReady) return true;
  if (!(await agentEngineReadyOn(handle))) return false;
  const rows = await handle.execute<{ ok: boolean }>(closingSql());
  closingReady = [...rows][0]?.ok === true;
  return closingReady;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentClosingReady(): void {
  closingReady = false;
  closingBehind = false;
}

/** Tests: a server one migration behind — the probe answers «no» until forgotten. */
export function __pretendAgentClosingBehind(): void {
  closingBehind = true;
  closingReady = false;
}

let moneyReady = false;
let moneyBehind = false;

const moneySql = () => sql`
  SELECT to_regclass('public.agent_concessions') IS NOT NULL
     AND to_regclass('public.payment_claims') IS NOT NULL AS ok`;

/**
 * Does stage 6's migration (`agent_money`) exist — the discount ledger and the payment claims
 * (docs/ai-toliq/qurish/STAGE-4-6.md §6.4)? Cached TRUE only, chained after stage 3a's. Behind: `concede`,
 * `payment_claim` and `debt_request` are not offered to the model, no button is drawn, a balance waits for a press.
 */
export async function agentMoneyReady(): Promise<boolean> {
  if (moneyBehind) return false;
  if (moneyReady) return true;
  if (!(await agentInboxReady())) return false;
  try {
    return await agentMoneyReadyOn(db);
  } catch (err) {
    logger.warn({ err }, '[agent] agent_money not checked');
    return false;
  }
}

/** The same answer on the CALLER's handle — inside a transaction a pooled probe is #714's freeze. */
export async function agentMoneyReadyOn(handle: Db | Tx): Promise<boolean> {
  if (moneyBehind) return false;
  if (moneyReady) return true;
  if (!(await agentInboxReadyOn(handle))) return false;
  const rows = await handle.execute<{ ok: boolean }>(moneySql());
  moneyReady = [...rows][0]?.ok === true;
  return moneyReady;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentMoneyReady(): void {
  moneyReady = false;
  moneyBehind = false;
}

/** Tests: a server one migration behind — the probe answers «no» until forgotten. */
export function __pretendAgentMoneyBehind(): void {
  moneyBehind = true;
  moneyReady = false;
}

let quotesReady = false;
let quotesBehind = false;

/**
 * Does 0164 exist — stage 4's ledger of told prices (`agent/quotes.ts`)? Cached TRUE only, chained after 0159's.
 * Behind: no price is remembered, nothing but a VED price reaches a card, no file part is queued and nothing is
 * compared with what was told — today's behaviour. ALWAYS read before a transaction (#714), or through the handle form.
 */
export async function agentQuotesReady(): Promise<boolean> {
  if (quotesBehind) return false;
  if (quotesReady) return true;
  if (!(await agentEngineReady())) return false;
  try {
    return await agentQuotesReadyOn(db);
  } catch (err) {
    logger.warn({ err }, '[agent] 0164 not checked');
    return false;
  }
}

/** The same answer on the CALLER's handle (`winLead` stands inside its transaction). `to_regclass` never raises. */
export async function agentQuotesReadyOn(handle: Db | Tx): Promise<boolean> {
  if (quotesBehind) return false;
  if (quotesReady) return true;
  const rows = await handle.execute<{ ok: boolean }>(sql`SELECT to_regclass('public.agent_quotes') IS NOT NULL AS ok`);
  quotesReady = [...rows][0]?.ok === true;
  return quotesReady;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentQuotesReady(): void {
  quotesReady = false;
  quotesBehind = false;
}

/** Tests: a server one migration behind 0164 — the probe answers «no» until forgotten (the P1 idiom). */
export function __pretendAgentQuotesBehind(): void {
  quotesBehind = true;
  quotesReady = false;
}

let sensesReady = false;
let sensesBehind = false;

/**
 * Does 0160 exist — stage 2a «Ko'radi» (docs/ai-toliq/qurish/STAGE-2.md §3)? Its two tables: what was read off a file,
 * and what the customer said of it. Cached TRUE only (the idiom of the probes above), chained after 0155's: the
 * read-back is a PART of a turn and the wake an `agent.event`. Behind: no reading is made, a media burst meets stage
 * 1a's tayyor matn, the gate asks `burstHadMedia` as before and the page draws no «O'qilganlar».
 */
export async function agentSensesReady(): Promise<boolean> {
  if (sensesBehind) return false;
  if (sensesReady) return true;
  if (!(await agentEngineReady())) return false;
  try {
    const rows = await db.execute<{ ok: boolean }>(sql`
      SELECT to_regclass('public.agent_readings') IS NOT NULL AND to_regclass('public.agent_readbacks') IS NOT NULL AS ok`);
    sensesReady = [...rows][0]?.ok === true;
  } catch (err) {
    logger.warn({ err }, '[agent] 0160 not checked');
    return false;
  }
  return sensesReady;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentSensesReady(): void {
  sensesReady = false;
  sensesBehind = false;
}

/** Tests: a server one migration behind 0160 — the probe answers «no» until forgotten (the P1 idiom). */
export function __pretendAgentSensesBehind(): void {
  sensesBehind = true;
  sensesReady = false;
}

let accountsReady = false;
let accountsBehind = false;

/**
 * Does 0161 exist — the AI's numbers (docs/ai-toliq/qurish/STAGE-7-9.md §A3)? Cached TRUE only, the idiom of the
 * probes above, chained after 0159's. Behind: the ramp is the config's own, the restriction alarm says what it said
 * before, and the two panels are not drawn.
 */
export async function agentAccountsReady(): Promise<boolean> {
  if (accountsBehind) return false;
  if (accountsReady) return true;
  if (!(await agentEngineReady())) return false;
  try {
    return await agentAccountsReadyOn(db);
  } catch (err) {
    logger.warn({ err }, '[agent] 0161 not checked');
    return false;
  }
}

/** The same answer on the CALLER's handle (#714) — `to_regclass` never raises, so it aborts no transaction. */
export async function agentAccountsReadyOn(handle: Db | Tx): Promise<boolean> {
  if (accountsBehind) return false;
  if (accountsReady) return true;
  if (!(await agentEngineReadyOn(handle))) return false;
  const rows = await handle.execute<{ ok: boolean }>(sql`SELECT to_regclass('public.agent_accounts') IS NOT NULL AS ok`);
  accountsReady = [...rows][0]?.ok === true;
  return accountsReady;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentAccountsReady(): void {
  accountsReady = false;
  accountsBehind = false;
}

/** Tests: a server one migration behind 0161. */
export function __pretendAgentAccountsBehind(): void {
  accountsBehind = true;
  accountsReady = false;
}

let guardReady = false;
let guardBehind = false;

const guardSql = () => sql`
  SELECT to_regclass('public.agent_reviews') IS NOT NULL
     AND to_regclass('public.agent_guard_shadow') IS NOT NULL
     AND to_regclass('public.agent_action_uses') IS NOT NULL AS ok`;

/**
 * Does 0162 exist — stage 3b's tables (docs/ai-toliq/qurish/STAGE-3B.md §3.2)? Cached TRUE only, chained after
 * 0159's. Behind: a right the owner stored still holds a reply back (that table is 0159's), but no use is written, the
 * checker reads nothing whatever its setting says, and the page says the server is waiting for its migration.
 */
export async function agentGuardReady(): Promise<boolean> {
  if (guardBehind) return false;
  if (guardReady) return true;
  if (!(await agentEngineReady())) return false;
  try {
    return await agentGuardReadyOn(db);
  } catch (err) {
    logger.warn({ err }, '[agent] 0162 not checked');
    return false;
  }
}

/** The same answer on the caller's handle (#714; the `agentEngineReadyOn` idiom). */
export async function agentGuardReadyOn(handle: Db | Tx): Promise<boolean> {
  if (guardBehind) return false;
  if (guardReady) return true;
  if (!(await agentEngineReadyOn(handle))) return false;
  const rows = await handle.execute<{ ok: boolean }>(guardSql());
  guardReady = [...rows][0]?.ok === true;
  return guardReady;
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentGuardReady(): void {
  guardReady = false;
  guardBehind = false;
}

/** Tests: a server one migration behind 0162 — the probe answers «no» until forgotten. */
export function __pretendAgentGuardBehind(): void {
  guardBehind = true;
  guardReady = false;
}

let readyTextsReady = false;
let readyTextsBehind = false;

const readyTextsSql = () => sql`
  SELECT to_regclass('public.agent_block_texts') IS NOT NULL
     AND to_regclass('public.agent_turn_blocks') IS NOT NULL
     AND to_regclass('public.agent_chat_roads') IS NOT NULL
     AND to_regclass('public.agent_action_steps') IS NOT NULL
     AND to_regclass('public.agent_fact_checks') IS NOT NULL AS ok`;

/**
 * Does 0171 exist — ready texts, the chat's road, the nightly check, the step-down? Cached TRUE only, chained after
 * 0162's. Behind: the switch reads as off, nothing is checked at night and no right moves by itself.
 */
export async function agentReadyTextsReady(): Promise<boolean> {
  if (readyTextsBehind) return false;
  if (readyTextsReady) return true;
  if (!(await agentGuardReady())) return false;
  try {
    const rows = await db.execute<{ ok: boolean }>(readyTextsSql());
    readyTextsReady = [...rows][0]?.ok === true;
    return readyTextsReady;
  } catch (err) {
    logger.warn({ err }, '[agent] 0171 not checked');
    return false;
  }
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentReadyTextsReady(): void {
  readyTextsReady = false;
  readyTextsBehind = false;
}

/** Tests: a server one migration behind 0171. */
export function __pretendAgentReadyTextsBehind(): void {
  readyTextsBehind = true;
  readyTextsReady = false;
}

let measureReady = false;
let measureBehind = false;

/**
 * Does 0163 exist — the Monday report's table (stage 9 P2)? Cached TRUE only, like the probes above, and chained after
 * none of them: the table names nothing of theirs. Behind: the page reads live and the Monday job does nothing.
 */
export async function agentMeasureReady(): Promise<boolean> {
  if (measureBehind) return false;
  if (measureReady) return true;
  try {
    const rows = await db.execute<{ ok: boolean }>(sql`SELECT to_regclass('public.agent_weekly_reports') IS NOT NULL AS ok`);
    measureReady = [...rows][0]?.ok === true;
    return measureReady;
  } catch (err) {
    logger.warn({ err }, '[agent] 0163 not checked');
    return false;
  }
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentMeasureReady(): void {
  measureReady = false;
  measureBehind = false;
}

/** Tests: a server one migration behind 0163. */
export function __pretendAgentMeasureBehind(): void {
  measureBehind = true;
  measureReady = false;
}

let versionsReady = false;
let versionsBehind = false;

/**
 * Does 0166 exist — what the AI knew when it wrote (stage 9 P4)? Cached TRUE only, like the probes above. Behind: no
 * draft is stamped, the page offers no version, and nothing else changes.
 */
export async function agentVersionsReady(): Promise<boolean> {
  if (versionsBehind) return false;
  if (versionsReady) return true;
  try {
    const rows = await db.execute<{ ok: boolean }>(sql`SELECT to_regclass('public.agent_versions') IS NOT NULL AS ok`);
    versionsReady = [...rows][0]?.ok === true;
    return versionsReady;
  } catch (err) {
    logger.warn({ err }, '[agent] 0166 not checked');
    return false;
  }
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentVersionsReady(): void {
  versionsReady = false;
  versionsBehind = false;
}

/** Tests: a server one migration behind 0166. */
export function __pretendAgentVersionsBehind(): void {
  versionsBehind = true;
  versionsReady = false;
}

let firstReady = false;
let firstBehind = false;

/**
 * Does 0168 exist — the campaigns and the write-first plans (stage 8)? Cached TRUE only. The stops of the same
 * migration have their own probe in the platform (`contactStopsReady`), because the broadcast asks it too.
 */
export async function agentFirstReady(): Promise<boolean> {
  if (firstBehind) return false;
  if (firstReady) return true;
  try {
    const rows = await db.execute<{ ok: boolean }>(
      sql`SELECT to_regclass('public.agent_first_plans') IS NOT NULL
             AND to_regclass('public.agent_campaigns') IS NOT NULL
             AND to_regclass('public.agent_contact_stops') IS NOT NULL AS ok`,
    );
    firstReady = [...rows][0]?.ok === true;
    return firstReady;
  } catch (err) {
    logger.warn({ err }, '[agent] 0168 not checked');
    return false;
  }
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetAgentFirstReady(): void {
  firstReady = false;
  firstBehind = false;
}

/** Tests: a server one migration behind 0168. */
export function __pretendAgentFirstBehind(): void {
  firstBehind = true;
  firstReady = false;
}

/** Why the layer was disarmed — the person's press, the agent's «off», or a step-down (§18.3). */
export type AutoDisarmReason =
  | 'manual'
  | 'agent_off'
  | 'owner_changed'
  | 'feedback'
  | 'blocked'
  | 'bot_question'
  // The agent's account set back to «Shaxsiy raqam» (crm `setWorkAccount`, fix pass A, C5): arming needs «Ish raqami».
  | 'not_work_account'
  // The machine's own «off» (`forceAgentOff`), with WHY — each reason worded apart (forced-off, fix pass B, C10).
  | `forced: ${ForcedOffReason}`;

/** The `last_error` of a reply a disarm took back (card-io CANCEL_WORDS names it). */
export const AUTO_OFF_CANCEL = 'auto_off';

/**
 * The auto layer off, INSIDE the caller's transaction (§18.3: «off» disarms
 * the layer in the same transaction; re-arming is always his press): armed
 * no more, the reason and the moment stamped, and every reply still WAITING
 * its press — or CLAIMED by the sweep and not yet pressed — stopped (fix
 * pass A, C2/C5). That is safe because the machine's approval takes this row
 * FOR SHARE as its first statement and moves its verdict to 'pressed' as its
 * last (decide `auto`, auto-send `autoPressStandsInTx`/`settleAutoPressInTx`):
 * a disarm that locks the row first makes the press lose, and one that waits
 * on the press finds its verdict already 'pressed'.
 *
 * `takeBack`: also take back what the machine approved and has not yet sent
 * (outbox 'agent' under a 'pressed' verdict) — the person's «o‘chirish», a
 * step-down and «Shaxsiy raqam» mean «stop sending by yourself», and a reply
 * pressed a second before must not reach the customer after it. «Off» and a
 * forced off cancel EVERY waiting reply themselves, with their own reason.
 *
 * The caller asks `agentAutoReady()` BEFORE its transaction: a statement on a
 * missing table would abort it.
 */
export async function disarmAutoInTx(
  tx: Tx,
  reason: AutoDisarmReason,
  by: string | null,
  opts: { takeBack?: boolean } = {},
): Promise<{ wasArmed: boolean; stoppedDraftIds: string[]; takenBackDraftIds: string[] }> {
  const now = new Date();
  const was = await tx
    .update(agentAutoConfig)
    .set({ armedAt: null, armedBy: null, disarmedAt: now, disarmReason: reason.slice(0, 200), updatedAt: now })
    .where(and(eq(agentAutoConfig.id, 1), isNotNull(agentAutoConfig.armedAt)))
    .returning({ id: agentAutoConfig.id });
  const stopped = await tx
    .update(agentAutoVerdicts)
    .set({ state: 'stopped', outcome: 'disarmed', stoppedAt: now, stoppedBy: by })
    .where(inArray(agentAutoVerdicts.state, ['waiting', 'pressing']))
    .returning({ draftId: agentAutoVerdicts.draftId });
  let takenBack: string[] = [];
  if (opts.takeBack) {
    // The send step claims by 'agent' (outbox-store `claimAgentSend`): a row already 'sending' is in flight and goes.
    // A turn's parts still parked behind it go with their turn (stage 1b P1) — one draft each, however many parts.
    const rows = await tx
      .update(agentOutbox)
      .set({ status: 'cancelled', lastError: `${AUTO_OFF_CANCEL}: ${reason}`.slice(0, 500) })
      .where(
        and(
          inArray(agentOutbox.status, [...OUTBOX_WAITING]),
          // …and the holding lines the code sent alone (stage 1b P2, review SEND-3): nobody pressed them and no verdict
          // names them, but they go only while the layer is armed — the same machine, taken back with it.
          sql`(EXISTS (SELECT 1 FROM agent_auto_verdicts v WHERE v.draft_id = ${agentOutbox}.draft_id AND v.state = 'pressed') OR ${loneHoldingSql})`,
        ),
      )
      .returning({ draftId: agentOutbox.draftId });
    takenBack = draftsOf(rows);
  }
  return { wasArmed: was.length > 0, stoppedDraftIds: stopped.map((r) => r.draftId), takenBackDraftIds: takenBack };
}

function toConfig(row: typeof agentConfig.$inferSelect): AgentConfig {
  return {
    // A row someone set to 'auto' by hand is not a mode this phase runs.
    mode: row.mode === 'shadow' ? 'shadow' : 'off',
    ownerUserId: row.ownerUserId,
    sessionExclusiveAt: row.sessionExclusiveAt,
    humanPauseMin: row.humanPauseMin,
    dailyDraftCap: row.dailyDraftCap,
    dailyTokenCap: row.dailyTokenCap,
    startedAt: row.startedAt,
    styleGuide: row.styleGuide,
    styleGuideProposed: row.styleGuideProposed,
    styleApprovedAt: row.styleApprovedAt,
    // numeric comes back as text; the CHECK keeps it positive, finite, < 1 000.
    aviaUsdPerKg: row.aviaUsdPerKg === null ? null : Number(row.aviaUsdPerKg),
    aviaRateSetAt: row.aviaRateSetAt,
    aviaRateSetBy: row.aviaRateSetBy,
    updatedAt: row.updatedAt,
  };
}

/** The config, or null when 0138 has not landed. */
export async function readAgentConfig(handle: Db | Tx = db): Promise<AgentConfig | null> {
  if (!(await agentTablesReady())) return null;
  const [row] = await handle.select().from(agentConfig).where(eq(agentConfig.id, 1));
  return row ? toConfig(row) : null;
}

/** Is the agent drafting right now? */
export function agentRunning(config: AgentConfig | null): config is AgentConfig & { ownerUserId: string } {
  return config !== null && config.mode === 'shadow' && config.ownerUserId !== null && config.sessionExclusiveAt !== null;
}

/**
 * Who may open the agent's page, its commands and its settings (fit-11): the
 * configured owner, or anyone holding the super_admin ROLE (a role predicate,
 * not a permission — #170: a new code would not reach his customised roles).
 * Deciding a DRAFT asks its own question (`decideDraft` → speakers
 * `maySpeakForSeat`): a personal account's holder alone (leak-5), on the AI
 * number its pair from «Kim javob beradi» (stage 1b P3). Being the pair opens
 * nothing here (his 1a answer, J17): the deputy decides on his Telegram copy.
 */
export function mayRunAgent(
  actor: { id: string; roles: readonly string[] },
  config: Pick<AgentConfig, 'ownerUserId'> | null,
): boolean {
  if (actor.roles.includes('super_admin')) return true;
  return config !== null && config.ownerUserId !== null && config.ownerUserId === actor.id;
}

export type AgentConfigRefusal =
  | 'not_ready'
  | 'forbidden'
  /** The AI seat names the account the AI speaks from, and no one else (SPEC-P2-v2 K4). */
  | 'seat_not_holder'
  | 'not_account_holder'
  | 'auto_not_in_phase1'
  | 'no_owner'
  | 'session_not_confirmed'
  | 'owner_not_connected'
  | 'turn_off_first'
  | 'bad_value'
  /** «✅ Ustama to'g'ri» pressed on a page that showed another rule than the one stored now (fix pass 1, finding 9). */
  | 'markup_changed';

export class AgentConfigError extends Error {
  constructor(public readonly code: AgentConfigRefusal) {
    super(code);
  }
}

type AgentActor = { id: string; roles: readonly string[] };

/**
 * The one audit row id the agent's own settings are written against (every `agent_config` change since 0138) —
 * named, so a writer in another file (the designations, stage 1a) audits beside them without a second literal.
 */
export const AGENT_CONFIG_AUDIT_ID = '00000000-0000-0000-0000-000000000136';

/**
 * Who names the AI's PEOPLE and its face: the super_admin ROLE (a role predicate, not a permission — #170: a new
 * code would not reach his customised roles). Extracted from `setAgentSeat`'s inline check (stage 1a §3.2) so the
 * designations («Kim javob beradi») ask THIS and never restate a role — design §11.2: no role key in their file.
 * The holder alone is not enough: who receives a signal or a card is the company's choice, not the account's.
 */
export function mayGovernAgent(actor: { roles: readonly string[] }): boolean {
  return actor.roles.includes('super_admin');
}

async function lockConfig(tx: Tx): Promise<AgentConfig> {
  const [row] = await tx.select().from(agentConfig).where(eq(agentConfig.id, 1)).for('update');
  if (!row) throw new AgentConfigError('not_ready');
  return toConfig(row);
}

/** Does this user hold a Telegram connection here that is not signed out? */
/**
 * Is the account the agent speaks from still connected? The page and `/agent` ask it (2026-11-14: on his server the
 * agent's owner was a person whose own Telegram had been signed out on 11-11, while the connected AI-seat number was
 * nobody's agent — the listener on it drafted nothing for two weeks and the page said only «tinglovchi yangilanmagan»).
 */
export async function agentOwnerConnected(userId: string): Promise<boolean> {
  return ownerConnected(db, userId);
}

async function ownerConnected(handle: Db | Tx, userId: string): Promise<boolean> {
  const [acc] = await handle
    .select({ status: tgAccounts.status, sessionEnc: tgAccounts.sessionEnc })
    .from(tgAccounts)
    .where(eq(tgAccounts.managerUserId, userId));
  return acc !== undefined && acc.status !== 'signed_out' && acc.sessionEnc !== null;
}

export interface ModeChange {
  config: AgentConfig;
  /** Pending/editing drafts retired by an «off» — their cards are the caller's to edit. */
  expiredDraftIds: string[];
  /**
   * Approved replies that had not started sending, cancelled by an «off» — ONE row id per reply (stage 1b P1: a turn's
   * parts are one reply), so a caller that counts them or redraws a card per id does so per reply.
   */
  cancelledOutboxIds: string[];
}

/**
 * Switch the agent on (shadow) or off.
 *
 * «off» is the kill switch (map P12): the mode the pump reads every tick, plus
 * every approved reply that has not started sending cancelled and every live
 * draft expired, in ONE transaction — a press of «off» leaves nothing that a
 * later tick could still send.
 */
export async function setAgentMode(actor: AgentActor, mode: string, ctx: AuditContext): Promise<ModeChange> {
  if (mode === 'auto') throw new AgentConfigError('auto_not_in_phase1');
  if (mode !== 'off' && mode !== 'shadow') throw new AgentConfigError('bad_value');
  if (!(await agentTablesReady())) throw new AgentConfigError('not_ready');
  const pre = await readAgentConfig();
  if (!pre) throw new AgentConfigError('not_ready');
  if (mode === 'shadow') {
    if (!pre.ownerUserId) throw new AgentConfigError('no_owner');
    if (actor.id !== pre.ownerUserId) throw new AgentConfigError('not_account_holder');
    if (!pre.sessionExclusiveAt) throw new AgentConfigError('session_not_confirmed');
    if (!(await ownerConnected(db, pre.ownerUserId))) throw new AgentConfigError('owner_not_connected');
  } else if (!mayRunAgent(actor, pre)) {
    throw new AgentConfigError('forbidden');
  }
  // Read BEFORE the transaction: a statement on a missing table would abort it.
  const autoReady = mode === 'off' && (await agentAutoReady());

  return db.transaction(async (tx) => {
    const before = await lockConfig(tx);
    let expiredDraftIds: string[] = [];
    let cancelledOutboxIds: string[] = [];
    if (mode === 'off') {
      // «Off» disarms «o'zi yuborish» in the same transaction (§18.3); re-arming is always his press.
      if (autoReady) await disarmAutoInTx(tx, 'agent_off', actor.id);
      // Every waiting row — a turn's head and the parts parked behind it (stage 1b P1); one id per REPLY back, so the
      // count he is told and the cards redrawn are per reply, never per message.
      const cancelled = await tx
        .update(agentOutbox)
        .set({ status: 'cancelled', lastError: 'agent_off' })
        .where(inArray(agentOutbox.status, [...OUTBOX_WAITING]))
        .returning({ id: agentOutbox.id, draftId: agentOutbox.draftId });
      cancelledOutboxIds = onePerDraft(cancelled).map((r) => r.id);
      const expired = await tx
        .update(agentDrafts)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(inArray(agentDrafts.status, ['pending', 'editing']))
        .returning({ id: agentDrafts.id });
      expiredDraftIds = expired.map((r) => r.id);
    }
    const now = new Date();
    const [row] = await tx
      .update(agentConfig)
      .set({
        mode,
        updatedBy: actor.id,
        updatedAt: now,
        ...(mode === 'shadow' && !before.startedAt ? { startedAt: now } : {}),
      })
      .where(eq(agentConfig.id, 1))
      .returning();
    await writeAudit(tx, ctx, {
      entityType: 'agent_config',
      entityId: AGENT_CONFIG_AUDIT_ID,
      action: 'update',
      before: { mode: before.mode },
      after: { mode, expired: expiredDraftIds.length, cancelled: cancelledOutboxIds.length },
    });
    return { config: toConfig(row!), expiredDraftIds, cancelledOutboxIds };
  });
}

/**
 * Whose account the agent speaks from — a super_admin's choice, among people
 * who can sign in and hold a live connection. Only while the agent is off: a
 * new owner is a new account, and the old one's confirmation does not carry
 * over (the session exclusivity is a fact about ONE session).
 */
export async function setAgentOwner(actor: AgentActor, userId: string | null, ctx: AuditContext): Promise<AgentConfig> {
  if (!actor.roles.includes('super_admin')) throw new AgentConfigError('forbidden');
  if (!(await agentTablesReady())) throw new AgentConfigError('not_ready');
  if (userId !== null) {
    const [u] = await db.select({ live: canLogInSql() }).from(users).where(eq(users.id, userId));
    if (!u?.live) throw new AgentConfigError('bad_value');
    if (!(await ownerConnected(db, userId))) throw new AgentConfigError('owner_not_connected');
  }
  const autoReady = await agentAutoReady();
  return db.transaction(async (tx) => {
    const before = await lockConfig(tx);
    if (before.mode !== 'off') throw new AgentConfigError('turn_off_first');
    const changed = before.ownerUserId !== userId;
    // A new account is a new person's name: whatever was armed was armed by the old holder (§18.3).
    if (autoReady) await disarmAutoInTx(tx, 'owner_changed', actor.id);
    const [row] = await tx
      .update(agentConfig)
      .set({
        ownerUserId: userId,
        ...(changed ? { sessionExclusiveAt: null, sessionExclusiveBy: null } : {}),
        updatedBy: actor.id,
        updatedAt: new Date(),
      })
      .where(eq(agentConfig.id, 1))
      .returning();
    await writeAudit(tx, ctx, {
      entityType: 'agent_config',
      entityId: AGENT_CONFIG_AUDIT_ID,
      action: 'update',
      before: { ownerUserId: before.ownerUserId },
      after: { ownerUserId: userId },
    });
    return toConfig(row!);
  });
}

/**
 * «Eski serverda Telegram sessiyasi yo'q qilindi» (review ban-9, his Q1 ⭐).
 * The advisory lock that keeps a session to one process works per DATABASE,
 * and the rollback VPS has its own copy of the session and the key. Nothing
 * this release writes can reach that machine, so the agent cannot leave «off»
 * until the person responsible SAYS it is gone. The holder or a super_admin.
 */
export async function confirmSessionExclusive(actor: AgentActor, ctx: AuditContext): Promise<AgentConfig> {
  if (!(await agentTablesReady())) throw new AgentConfigError('not_ready');
  return db.transaction(async (tx) => {
    const before = await lockConfig(tx);
    if (!before.ownerUserId) throw new AgentConfigError('no_owner');
    if (!mayRunAgent(actor, before)) throw new AgentConfigError('forbidden');
    const now = new Date();
    const [row] = await tx
      .update(agentConfig)
      .set({ sessionExclusiveAt: now, sessionExclusiveBy: actor.id, updatedBy: actor.id, updatedAt: now })
      .where(eq(agentConfig.id, 1))
      .returning();
    await writeAudit(tx, ctx, {
      entityType: 'agent_config',
      entityId: AGENT_CONFIG_AUDIT_ID,
      action: 'update',
      before: { sessionExclusiveAt: before.sessionExclusiveAt?.toISOString() ?? null },
      after: { sessionExclusiveAt: now.toISOString() },
    });
    return toConfig(row!);
  });
}

/** The numbers on /suhbatlar/ai — the holder or a super_admin; each bounded by the 0138 CHECKs. */
export async function setAgentNumbers(
  actor: AgentActor,
  values: { humanPauseMin?: number; dailyDraftCap?: number; dailyTokenCap?: number },
  ctx: AuditContext,
): Promise<AgentConfig> {
  const bad = (n: number | undefined, lo: number, hi: number) =>
    n !== undefined && (!Number.isInteger(n) || n < lo || n > hi);
  if (bad(values.humanPauseMin, 1, 10_080) || bad(values.dailyDraftCap, 0, 1_000) || bad(values.dailyTokenCap, 0, 50_000_000)) {
    throw new AgentConfigError('bad_value');
  }
  if (!(await agentTablesReady())) throw new AgentConfigError('not_ready');
  return db.transaction(async (tx) => {
    const before = await lockConfig(tx);
    if (!mayRunAgent(actor, before)) throw new AgentConfigError('forbidden');
    const [row] = await tx
      .update(agentConfig)
      .set({ ...values, updatedBy: actor.id, updatedAt: new Date() })
      .where(eq(agentConfig.id, 1))
      .returning();
    await writeAudit(tx, ctx, {
      entityType: 'agent_config',
      entityId: AGENT_CONFIG_AUDIT_ID,
      action: 'update',
      before: { humanPauseMin: before.humanPauseMin, dailyDraftCap: before.dailyDraftCap, dailyTokenCap: before.dailyTokenCap },
      after: values,
    });
    return toConfig(row!);
  });
}

/**
 * The avia rate's label among a draft's stored number sources (tools.ts
 * `avia`) — how a new rate finds the live drafts quoted at the old one. Here,
 * beside the rate, so the writer and the reader name one word.
 */
export const AVIA_RATE_LABEL = 'avia tarifi';

/**
 * His avia rate on /suhbatlar/ai (§17.14: «Avia hozir kg uchun 17$ dan») — the
 * one money figure the agent multiplies that is not the website's table. The
 * same door as the numbers: the configured owner or the super_admin role.
 * Null = avia is not quoted (the tool refuses and the model asks him). A rate
 * with more than cents is refused, never rounded: numeric(10,2) would round
 * it silently into a figure nobody typed. Stamped and audited.
 *
 * A pending draft quoted at another rate stops being sendable in the same
 * transaction (review A3): ✅ re-runs the policy over the draft's STORED
 * sources, which still carry the old rate and the old total, so without this
 * yesterday's figure would pass G1 and leave. It is retired — `superseded`,
 * `policy.stale = 'avia_rate'` — and its card says why. A draft he is
 * rewriting himself ('editing') is his words and is left alone; one he already
 * approved was his decision on the figure the card showed.
 */
export async function setAviaRate(actor: AgentActor, value: number | null, ctx: AuditContext): Promise<AgentConfig> {
  if (value !== null) {
    if (!Number.isFinite(value) || !(value > 0) || !(value < 1000)) throw new AgentConfigError('bad_value');
    if (Math.abs(Math.round(value * 100) - value * 100) > 1e-6) throw new AgentConfigError('bad_value');
  }
  if (!(await agentTablesReady())) throw new AgentConfigError('not_ready');
  const out = await db.transaction(async (tx) => {
    const before = await lockConfig(tx);
    if (!mayRunAgent(actor, before)) throw new AgentConfigError('forbidden');
    const now = new Date();
    const [row] = await tx
      .update(agentConfig)
      .set({
        aviaUsdPerKg: value === null ? null : value.toFixed(2),
        aviaRateSetAt: now,
        aviaRateSetBy: actor.id,
        updatedBy: actor.id,
        updatedAt: now,
      })
      .where(eq(agentConfig.id, 1))
      .returning();
    await writeAudit(tx, ctx, {
      entityType: 'agent_config',
      entityId: AGENT_CONFIG_AUDIT_ID,
      action: 'update',
      before: { aviaUsdPerKg: before.aviaUsdPerKg },
      after: { aviaUsdPerKg: value },
    });
    // jsonpath, so a draft whose policy has no sources array is simply not one.
    const quoted = sql`jsonb_path_exists(${agentDrafts.policy}, '$.memory.sources[*] ? (@.label == $l && (!($v.type() == "number") || @.value != $v))', ${JSON.stringify({ l: AVIA_RATE_LABEL, v: value })}::jsonb)`;
    const stale = await tx
      .update(agentDrafts)
      .set({ status: 'superseded', policy: sql`${agentDrafts.policy} || ${JSON.stringify({ stale: 'avia_rate' })}::jsonb`, updatedAt: now })
      .where(and(eq(agentDrafts.status, 'pending'), quoted))
      .returning({ id: agentDrafts.id });
    return { config: toConfig(row!), stale: stale.map((r) => r.id) };
  });
  for (const id of out.stale) {
    const { refreshAgentCard } = await import('./card-io');
    await refreshAgentCard(id).catch((err: unknown) => logger.warn({ err, draftId: id }, '[agent] card not refreshed'));
  }
  return out.config;
}

/**
 * The flight's days on /suhbatlar/ai (stage 1a P7, his 2 b: «3-5 kun»; `agent_avia_days`) — the avia rate's door: the
 * AI's holder or a super_admin (`mayRunAgent`). Typed as «N-M» whole days; spaces and a typed dash of another kind
 * («3–5», «3 - 5») are folded first, then the setting's own shape decides (`aviaDaysRange`: N from 1, M up to 60, N
 * below M — a range, never one figure, which would read as a promise); anything else is refused, never guessed at.
 * Audited under the settings' entity id. Read once per run (settings `aviaDays`): the next run's rule 9, avia tool and
 * company rule say it. A draft written before is judged again by the new pair at ✅ and at the machine's press
 * (policy-input `policyFor`, avia-days `withAviaDaysNow`): one that states the old days loses its ✅ there and its card
 * says why — nothing is retired here, because whether a reply SAYS a day takes reading its body (the rate's drafts are
 * known by their label alone, `setAviaRate`).
 */
export async function setAviaDays(actor: AgentActor, raw: string, ctx: AuditContext): Promise<string> {
  const { SETTINGS_AUDIT_ID, aviaDaysRange, getSetting, setSetting } = await import('../../platform/settings/service');
  const days = aviaDaysRange(raw.replace(/\s+/gu, '').replace(/[‐‑‒–—−]/gu, '-'));
  if (days === null) throw new AgentConfigError('bad_value');
  if (!(await agentTablesReady())) throw new AgentConfigError('not_ready');
  const config = await readAgentConfig();
  if (!mayRunAgent(actor, config)) throw new AgentConfigError('forbidden');
  const value = `${days.min}-${days.max}`;
  const before = await getSetting('agent_avia_days');
  if (before === value) return value;
  await setSetting('agent_avia_days', value, actor.id);
  await writeAudit(db, ctx, {
    entityType: 'settings',
    entityId: SETTINGS_AUDIT_ID,
    action: 'update',
    before: { agent_avia_days: before },
    after: { agent_avia_days: value },
  });
  return value;
}

/**
 * «Bu akkaunt — AI sotuvchi (alohida hodim)» (SPEC-P2-v2 K4): the super_admin names the account the AI speaks from as
 * the AI's own seat — a settings row (`agent_seat_user_id`, platform/settings/agent-seat.ts), never a column on
 * agent_config. The named user must BE the current holder at the press: the config row is taken FOR UPDATE first,
 * so a `setAgentOwner` racing it cannot slip a different holder in between the check and the write. Null clears it
 * (the row goes). Audited under the settings' one entity id with the key in before/after, like every settings
 * write. Re-pointing the holder later does NOT clear it: the page says «AI o'rni boshqa foydalanuvchida», and every
 * seat-only act stops (`holderIsSeat` is false) until he names the seat again.
 */
export async function setAgentSeat(actor: AgentActor, userId: string | null, ctx: AuditContext): Promise<string | null> {
  if (!mayGovernAgent(actor)) throw new AgentConfigError('forbidden');
  if (!(await agentTablesReady())) throw new AgentConfigError('not_ready');
  const { AGENT_SEAT_KEY, agentSeatUserId } = await import('../../platform/settings/agent-seat');
  const { SETTINGS_AUDIT_ID } = await import('../../platform/settings/service');
  return db.transaction(async (tx) => {
    const config = await lockConfig(tx);
    if (userId !== null && config.ownerUserId !== userId) throw new AgentConfigError('seat_not_holder');
    const before = await agentSeatUserId(tx);
    if (before === userId) return userId;
    if (userId === null) {
      await tx.execute(sql`DELETE FROM settings WHERE key = ${AGENT_SEAT_KEY}`);
    } else {
      await tx.execute(sql`
        INSERT INTO settings (key, value, updated_by, updated_at)
        VALUES (${AGENT_SEAT_KEY}, to_jsonb(${userId}::text), ${actor.id}::uuid, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`);
    }
    await writeAudit(tx, ctx, {
      entityType: 'settings',
      entityId: SETTINGS_AUDIT_ID,
      action: 'update',
      before: { [AGENT_SEAT_KEY]: before },
      after: { [AGENT_SEAT_KEY]: userId },
    });
    return userId;
  });
}

/**
 * The AI seat's open-calc cap on /suhbatlar/ai (SPEC-P2-v2 §1.3, his §7 Q11 ⭐ a) — a super_admin's alone: raising
 * it widens what a machine with no daily count may open at the VED, so it is no brake the holder pulls. A whole
 * number 1..200 (`readOpenCalcLimit`), never 0. Audited under the settings' entity id with the key in before/after.
 */
export async function setCalcOpenLimit(actor: AgentActor, raw: string, ctx: AuditContext): Promise<number> {
  if (!actor.roles.includes('super_admin')) throw new AgentConfigError('forbidden');
  const { OPEN_CALC_LIMIT_KEY, readOpenCalcLimit } = await import('../../platform/settings/calc-cap');
  const value = readOpenCalcLimit(raw.trim());
  if (value === null) throw new AgentConfigError('bad_value');
  const { SETTINGS_AUDIT_ID, getSetting, setSetting } = await import('../../platform/settings/service');
  const before = await getSetting(OPEN_CALC_LIMIT_KEY);
  await setSetting(OPEN_CALC_LIMIT_KEY, value, actor.id);
  await writeAudit(db, ctx, {
    entityType: 'settings',
    entityId: SETTINGS_AUDIT_ID,
    action: 'update',
    before: { [OPEN_CALC_LIMIT_KEY]: before },
    after: { [OPEN_CALC_LIMIT_KEY]: value },
  });
  return value;
}

/**
 * The persona's name (stage 1a P3, his answer 1: «GSR sotuv menejeri <ism>»; `agent_persona_name`) — the super_admin
 * role's, the seat's own door (`mayGovernAgent`): the name the AI gives every customer is a decision about the company,
 * as naming the seat is. Validated by the setting's own shape (letters and single spaces, at most 40 — a digit, a dot or
 * an emoji would be spoken to customers as written); white space folded first; '' clears it (no name). Audited under the
 * settings' entity id. Read once per run (settings `readAgentPersonaName`): the next run's head carries it.
 */
export async function setAgentPersonaName(actor: AgentActor, raw: string, ctx: AuditContext): Promise<string> {
  if (!mayGovernAgent(actor)) throw new AgentConfigError('forbidden');
  const { SETTINGS_AUDIT_ID, getSetting, personaNameValid, setSetting } = await import('../../platform/settings/service');
  const value = raw.trim().replace(/\s+/gu, ' ');
  if (!personaNameValid(value)) throw new AgentConfigError('bad_value');
  const before = await getSetting('agent_persona_name');
  if (before === value) return value;
  await setSetting('agent_persona_name', value, actor.id);
  await writeAudit(db, ctx, {
    entityType: 'settings',
    entityId: SETTINGS_AUDIT_ID,
    action: 'update',
    before: { agent_persona_name: before },
    after: { agent_persona_name: value },
  });
  return value;
}

/**
 * His markup on the VED's answer (SPEC-P2-v2 §2.1, his «foiz yokida fix summa qoshib ayitshni belgilash»; §00 A1: an
 * EMPTY value is «no markup» — the AI quotes the VED's own figure). ONE writer for the two own-door keys: the AI's
 * holder or a super_admin (`mayRunAgent`), the whole rule validated (`calcMarkupRuleValid` — a percent 0.01..100 with
 * at most two decimals, a fixed sum 1..5 000 whole dollars), both keys and their audit row in ONE transaction under the
 * settings' entity id.
 *
 * A change retires what was priced on the old rule (the `setAviaRate` precedent): pending machine VED-price drafts are
 * superseded (`stale: 'markup'`, their cards say so), and approved ones still waiting to go are cancelled by the
 * 'agent' compare-and-set (a row the listener has claimed is the one in flight). The confirmed stamp is NOT touched: a
 * rule other than the one he vouched for is `markup_unconfirmed` by comparison — `none` is a rule like any other.
 */
export async function setCalcMarkup(
  actor: AgentActor,
  input: { kind: string; value: string },
  ctx: AuditContext,
): Promise<{ kind: string; value: string; retired: number }> {
  const { SETTINGS_AUDIT_ID, calcMarkupRuleValid, getSetting } = await import('../../platform/settings/service');
  const kind = input.kind.trim();
  const value = input.value.trim().replace(',', '.');
  if (!calcMarkupRuleValid(kind, value)) throw new AgentConfigError('bad_value');
  if (!(await agentTablesReady())) throw new AgentConfigError('not_ready');
  const config = await readAgentConfig();
  if (!mayRunAgent(actor, config)) throw new AgentConfigError('forbidden');
  const before = { kind: await getSetting('agent_calc_markup_kind'), value: await getSetting('agent_calc_markup_value') };
  const { markupRuleOf } = await import('./calc-price');
  const { ruleString } = await import('./calc-markup');
  const rule = markupRuleOf(kind, value);
  if (rule === null) throw new AgentConfigError('bad_value');
  const ruleText = ruleString(rule);
  const now = new Date();
  // Drafts whose stored VED prices were made on another rule — read by the marks themselves (SPEC-P2-v2 §2.5).
  const otherRule = sql`jsonb_typeof(${agentDrafts.policy}->'memory'->'calcPrices') = 'array'
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(${agentDrafts.policy}->'memory'->'calcPrices') e WHERE e->>'rule' IS DISTINCT FROM ${ruleText})`;
  const out = await db.transaction(async (tx) => {
    for (const [key, v] of [
      ['agent_calc_markup_kind', kind],
      ['agent_calc_markup_value', value],
    ] as const) {
      await tx.execute(sql`
        INSERT INTO settings (key, value, updated_by, updated_at) VALUES (${key}, to_jsonb(${v}::text), ${actor.id}::uuid, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`);
    }
    await writeAudit(tx, ctx, {
      entityType: 'settings',
      entityId: SETTINGS_AUDIT_ID,
      action: 'update',
      before: { agent_calc_markup_kind: before.kind, agent_calc_markup_value: before.value },
      after: { agent_calc_markup_kind: kind, agent_calc_markup_value: value },
    });
    const stale = await tx
      .update(agentDrafts)
      .set({ status: 'superseded', policy: sql`${agentDrafts.policy} || ${JSON.stringify({ stale: 'markup' })}::jsonb`, updatedAt: now })
      .where(and(eq(agentDrafts.status, 'pending'), sql`${agentDrafts.finalBody} IS NULL`, otherRule))
      .returning({ id: agentDrafts.id });
    // The whole waiting turn (stage 1b P1): a part parked behind its head says the same price.
    const cancelled = await tx
      .update(agentOutbox)
      .set({ status: 'cancelled', lastError: 'calc_price_moved: the markup changed' })
      .where(
        and(
          inArray(agentOutbox.status, [...OUTBOX_WAITING]),
          inArray(
            agentOutbox.draftId,
            tx
              .select({ id: agentDrafts.id })
              .from(agentDrafts)
              .where(and(eq(agentDrafts.status, 'approved'), sql`${agentDrafts.finalBody} IS NULL`, otherRule)),
          ),
        ),
      )
      .returning({ draftId: agentOutbox.draftId });
    return { stale: stale.map((r) => r.id), cancelled: draftsOf(cancelled) };
  });
  const { settleSupersededAuto } = await import('./auto-send');
  for (const id of out.stale) await settleSupersededAuto(id).catch((err: unknown) => logger.warn({ err, draftId: id }, '[agent] superseded auto not settled'));
  const { refreshAgentCard } = await import('./card-io');
  for (const id of [...out.stale, ...out.cancelled]) {
    await refreshAgentCard(id).catch((err: unknown) => logger.warn({ err, draftId: id }, '[agent] card not refreshed'));
  }
  return { kind, value, retired: out.stale.length + out.cancelled.length };
}

/**
 * «✅ Ustama to'g'ri» on /suhbatlar/ai (SPEC-P2-v2 §2.1, his §7 Q5 ⭐): he vouches for the rule his page SHOWED — the
 * next machine VED price on it may go by itself. Stamped with the same writer his ✅ on a VED-price card uses. A rule
 * that cannot be read is refused (`bad_value`) — there is nothing to vouch for; and one that is no longer the rule his
 * page drew (`seen`, its canonical string) is refused `markup_changed` (fix pass 1, finding 9 — the shape of
 * «✅ Tarif to'g'ri», tariff-watch `confirmTariff`): another writer — a second super_admin, his own second tab — moved
 * it since, and a press never vouches for a rule nobody looked at.
 */
export async function confirmCalcMarkup(actor: AgentActor, seen: string, ctx: AuditContext): Promise<string> {
  if (!(await agentTablesReady())) throw new AgentConfigError('not_ready');
  const config = await readAgentConfig();
  if (!mayRunAgent(actor, config)) throw new AgentConfigError('forbidden');
  const { markupConfirmed, readMarkupRule, MARKUP_CONFIRMED_KEY } = await import('./calc-price');
  const { ruleString } = await import('./calc-markup');
  const rule = await readMarkupRule();
  if (rule === null) throw new AgentConfigError('bad_value');
  const text = ruleString(rule);
  if (text !== seen) throw new AgentConfigError('markup_changed');
  const before = await markupConfirmed();
  const { SETTINGS_AUDIT_ID } = await import('../../platform/settings/service');
  const { stampMarkupConfirmedInTx } = await import('./decide');
  await db.transaction(async (tx) => {
    await stampMarkupConfirmedInTx(tx, text, actor.id);
    await writeAudit(tx, ctx, {
      entityType: 'settings',
      entityId: SETTINGS_AUDIT_ID,
      action: 'update',
      before: { [MARKUP_CONFIRMED_KEY]: before },
      after: { [MARKUP_CONFIRMED_KEY]: text },
    });
  });
  return text;
}

/**
 * Tests: put the singleton back the way a file found it (#183 — a
 * configuration row is the next file's input on the one shared database).
 */
export async function __restoreAgentConfig(snapshot: AgentConfig | null): Promise<void> {
  if (!snapshot) return;
  await db
    .update(agentConfig)
    .set({
      mode: snapshot.mode,
      ownerUserId: snapshot.ownerUserId,
      sessionExclusiveAt: snapshot.sessionExclusiveAt,
      sessionExclusiveBy: snapshot.sessionExclusiveAt ? snapshot.ownerUserId : null,
      humanPauseMin: snapshot.humanPauseMin,
      dailyDraftCap: snapshot.dailyDraftCap,
      dailyTokenCap: snapshot.dailyTokenCap,
      startedAt: snapshot.startedAt,
      styleGuide: snapshot.styleGuide,
      styleGuideProposed: snapshot.styleGuideProposed,
      styleApprovedAt: snapshot.styleApprovedAt,
      styleApprovedBy: snapshot.styleApprovedAt ? snapshot.ownerUserId : null,
      aviaUsdPerKg: snapshot.aviaUsdPerKg === null ? null : snapshot.aviaUsdPerKg.toFixed(2),
      aviaRateSetAt: snapshot.aviaRateSetAt,
      aviaRateSetBy: snapshot.aviaRateSetBy,
    })
    .where(eq(agentConfig.id, 1));
}

/**
 * The machine's own «off» (review ban-2, ban-10, map P13): a restriction, a
 * second send-path flood in a day, two blocks in a week. Same effect as the
 * kill switch — no approved reply left to send, no live draft — written with
 * no actor, because nobody pressed anything. Returns null when the agent was
 * already off (the alarm is sent once, by the call that switched it). The
 * reason is one of a closed list (forced-off `ForcedOffReason`): «o'zi
 * yuborish» stores it as its last «off», and each is said as itself.
 */
export async function forceAgentOff(reason: ForcedOffReason): Promise<ModeChange | null> {
  if (!(await agentTablesReady())) return null;
  const autoReady = await agentAutoReady();
  return db.transaction(async (tx) => {
    const before = await lockConfig(tx);
    if (before.mode === 'off') return null;
    if (autoReady) await disarmAutoInTx(tx, `forced: ${reason}`, null);
    // Every waiting row, a turn's parked parts with their head (stage 1b P1); counted and returned per REPLY.
    const rows = await tx
      .update(agentOutbox)
      .set({ status: 'cancelled', lastError: `agent_off: ${reason}`.slice(0, 500) })
      .where(inArray(agentOutbox.status, [...OUTBOX_WAITING]))
      .returning({ id: agentOutbox.id, draftId: agentOutbox.draftId });
    const cancelled = onePerDraft(rows);
    const expired = await tx
      .update(agentDrafts)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(inArray(agentDrafts.status, ['pending', 'editing']))
      .returning({ id: agentDrafts.id });
    const [row] = await tx
      .update(agentConfig)
      .set({ mode: 'off', updatedBy: null, updatedAt: new Date() })
      .where(eq(agentConfig.id, 1))
      .returning();
    await writeAudit(tx, { actorId: null }, {
      entityType: 'agent_config',
      entityId: AGENT_CONFIG_AUDIT_ID,
      action: 'update',
      before: { mode: before.mode },
      after: { mode: 'off', reason, expired: expired.length, cancelled: cancelled.length },
    });
    return {
      config: toConfig(row!),
      expiredDraftIds: expired.map((r) => r.id),
      cancelledOutboxIds: cancelled.map((r) => r.id),
    };
  });
}
