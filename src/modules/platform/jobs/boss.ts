import PgBoss from 'pg-boss';
import { logger } from '../logger';

export const JOB_THUMBNAILS = 'files.thumbnails';
export const JOB_PROCESS_EVENTS = 'events.process';
export const JOB_SEND_TELEGRAM = 'notify.telegram';
export const JOB_RECOMPUTE_COSTS = 'costs.recompute';

const globalForBoss = globalThis as unknown as {
  boss?: PgBoss;
  /** boss.start() has run — enough to SEND jobs. */
  bossListening?: boolean;
  /** Every worker registration succeeded — this process WORKS jobs. */
  bossStarted?: boolean;
  /** Which registrations have succeeded, so a boot retry never re-runs one. */
  bossRegistered?: Set<string>;
  /** Queues this process has ensured exist, so enqueue pays the upsert once. */
  bossQueues?: Set<string>;
};

export function getBoss(): PgBoss {
  if (!globalForBoss.boss) {
    globalForBoss.boss = new PgBoss({
      connectionString: process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/gsr_dev',
    });
    globalForBoss.boss.on('error', (err) => logger.error({ err }, 'pg-boss error'));
  }
  return globalForBoss.boss;
}

/**
 * Observe the latch without touching it — the health probe's view. True only
 * after boss.start() AND every worker registration succeeded in THIS process
 * (#252 made the latch honest). A probe must never call startBoss(): a
 * health check that boots the worker fleet is a health check that lies the
 * other way.
 */
export function isBossStarted(): boolean {
  return globalForBoss.bossStarted === true;
}

/** boss.start() alone — the half that both senders and workers need. */
async function ensureListening(): Promise<PgBoss> {
  const boss = getBoss();
  if (!globalForBoss.bossListening) {
    await boss.start();
    globalForBoss.bossListening = true;
  }
  return boss;
}

/**
 * Every worker this application runs, BY NAME.
 *
 * Named so a partially-failed boot can retry without doubling anybody: the
 * old code re-ran the whole list from the top when one registration threw,
 * and `boss.work` is NOT idempotent — each call adds a fresh worker, so the
 * queues registered before the failure got a second worker on the retry and
 * every staff notification went out twice. The completed set survives the
 * retry; only the failed-and-after entries run again, each at most once.
 *
 * Exported for the test that proves exactly that with a boss that fails on
 * purpose — the real one cannot be made to fail on demand.
 */
export const WORKER_REGISTRATIONS: [string, (boss: PgBoss) => Promise<void>][] = [
  ['thumbnails', async (b) => (await import('./thumbnails')).registerThumbnailWorker(b)],
  ['notifications', async (b) => (await import('./notifications')).registerNotificationWorkers(b)],
  ['digest', async (b) => (await import('../../wms/reports/daily-digest')).registerDigestWorker(b)],
  // «Bitimsiz / hisobsiz yuk» (0153, his 12a): each seller's morning list, 09:05 Tashkent.
  ['cargo-no-calc', async (b) => (await import('../../wms/receipts/bitimsiz-alerts')).registerCargoNoCalcWorker(b)],
  ['cost-recompute', async (b) => (await import('./cost-recompute')).registerCostRecomputeWorker(b)],
  ['backup', async (b) => (await import('./backup')).registerBackupWorker(b)],
  // The evening's dump as a file in the owner's Telegram (2026-12-22).
  ['telegram-backup', async (b) => (await import('./backup')).registerTelegramBackupWorker(b)],
  ['object-backup', async (b) => (await import('./object-backup')).registerObjectBackupWorker(b)],
  ['restore-test', async (b) => (await import('./restore-test')).registerRestoreTestWorker(b)],
  ['crm', async (b) => (await import('../../wms/crm/digest')).registerCrmWorkers(b)],
  ['tasks', async (b) => (await import('../tasks/digest')).registerTaskWorkers(b)],
  // A task's files, fetched from Telegram onto the web (the topshiriq round).
  ['task-files', async (b) => (await import('../tasks/files-job')).registerTaskFilesWorker(b)],
  ['deals', async (b) => (await import('../../wms/deals/jobs')).registerDealWorkers(b)],
  ['unanswered', async (b) => (await import('../../wms/crm/unanswered-jobs')).registerUnansweredWorker(b)],
  ['silent-trucks', async (b) => (await import('../../wms/tracking/silent-jobs')).registerSilentTrucksWorker(b)],
  // A truck held past its typed border queue (docs/XORGOS-NAVBAT.md §3).
  ['late-queues', async (b) => (await import('../../wms/tracking/silent-jobs')).registerLateQueueWorker(b)],
  // «🧾 Tax refund» — the China-leaving truck's reminder (0153, docs/TAX-REFUND-BITIMSIZ.md §J6).
  ['tax-refund-morning', async (b) => (await import('../../wms/receipts/tax-refund-track-alerts')).registerTaxRefundMorningWorker(b)],
  ['receipt-ask-morning', async (b) => (await import('../../wms/receipts/ask-morning')).registerReceiptAskMorningWorker(b)],
  ['tax-refund', async (b) => (await import('../../wms/receipts/tax-refund-jobs')).registerTaxRefundSweepWorker(b)],
  // The Chinese name of every tarkib line (0155, docs/TARKIB-XITOYCHA.md §1).
  ['tarkib-zh', async (b) => (await import('../../wms/receipts/tarkib-zh-jobs')).registerTarkibZhWorker(b)],
  ['partner-terms', async (b) => (await import('../../wms/partners/terms-jobs')).registerPartnerTermsWorker(b)],
  ['owner-summary', async (b) => (await import('../../wms/reports/owner-summary-jobs')).registerOwnerSummaryWorker(b)],
  ['broadcast', async (b) => (await import('../broadcast/jobs')).registerBroadcastWorker(b)],
  ['birthdays', async (b) => (await import('../broadcast/jobs')).registerBirthdayWorker(b)],
  ['meta-leads', async (b) => (await import('../../wms/crm/meta-jobs')).registerMetaLeadWorker(b)],
  ['stale-automation', async (b) => (await import('../automation/stale-jobs')).registerStaleAutomationWorker(b)],
  ['prixod-work', async (b) => (await import('../../wms/receipts/work-ledger')).registerPrixodWorkWorkers(b)],
  ['logist-deputy', async (b) => (await import('../../wms/receipts/deputy')).registerDeputyWorker(b)],
  ['client-invoice-reminders', async (b) => (await import('../../wms/receipts/client-side')).registerInvoiceReminderWorker(b)],
  ['client-notices', async (b) => (await import('../../wms/notices/arrival-jobs')).registerClientNoticeWorker(b)],
  ['calc-overdue', async (b) => (await import('../../wms/calc/jobs')).registerCalcWorker(b)],
  ['calc-review', async (b) => (await import('../../wms/calc/jobs')).registerCalcReviewWorker(b)],
  ['calc-link-ask', async (b) => (await import('../../wms/calc/jobs')).registerCalcLinkAskWorker(b)],
  [
    'calc-prefill',
    async (b) => (await import('../../wms/calc/jobs')).registerCalcPrefillWorker(b),
  ],
  // The «Hisoblatish» collection's three jobs (docs/SAKKIZ-R3.md K15): the
  // reading, the collection's clock, and the add door's save — registered in
  // K so P1, P2 and P4 never touch this list.
  ['calc-intake-read', async (b) => (await import('../telegram/calc-read')).registerCalcIntakeReadWorker(b)],
  ['calc-intake-sweep', async (b) => (await import('../telegram/calc-intake-sweep')).registerCalcIntakeSweep(b)],
  ['calc-amend-save', async (b) => (await import('../telegram/calc-amend')).registerCalcAmendSaveWorker(b)],
  [
    'customs-import',
    async (b) => (await import('../../wms/customs/jobs')).registerCustomsImportWorker(b),
  ],
  [
    'customs-import-sweep',
    async (b) => (await import('../../wms/customs/jobs')).registerCustomsImportSweep(b),
  ],
  // B9 — the system watching itself (0115).
  [
    'listener-quiet',
    async (b) => (await import('../../wms/crm/listener-quiet-jobs')).registerListenerQuietWorker(b),
  ],
  ['system-errors-prune', async (b) => (await import('../diagnostics/jobs')).registerErrorsPruneWorker(b)],
  ['system-disk', async (b) => (await import('../diagnostics/jobs')).registerDiskWorker(b)],
  [
    'inbound-contact',
    async (b) => (await import('../../wms/crm/inbound-contact-jobs')).registerInboundContactWorker(b),
  ],
  ['debt-promises', async (b) => (await import('../../wms/debt/jobs')).registerDebtPromiseWorker(b)],
  // The price channel (his F, 2026-10-07): the drain + the correction marks,
  // and the membership sweep.
  ['price-channel', async (b) => (await import('../../wms/calc/channel-jobs')).registerPriceChannelWorker(b)],
  [
    'price-channel-members',
    async (b) => (await import('../telegram/price-channel')).registerPriceChannelMembersWorker(b),
  ],
  // Q5 a (0130): the bot's redelivery records, pruned past what Telegram can redeliver.
  ['telegram-prune', async (b) => (await import('../telegram/once')).registerTelegramPruneWorker(b)],
  // The staff group (0134): what the bot says there, and the Saturday rating + the month's champion.
  ['staff-group', async (b) => (await import('../telegram/staff-group-posts')).registerStaffGroupWorker(b)],
  ['staff-rating', async (b) => (await import('../../wms/staff/rating')).registerStaffRatingWorkers(b)],
  // The AI sotuvchi (0138): a customer's message drafted, his own reply
  // retiring the draft, and the one-minute sweep.
  // The SMS with a new client's code (0178).
  ['client-sms', async (b) => (await import('../../wms/client-sms/jobs')).registerClientSmsWorker(b)],
  // The AI's mailbox (0179): the letters, and their answers.
  ['agent-mail', async (b) => (await import('../../wms/agent-mail/jobs')).registerMailWorkers(b)],
  ['agent', async (b) => (await import('../../wms/agent/jobs')).registerAgentWorkers(b)],
];

/** Run each registration at most once per process, whatever failed before. */
export async function registerAllWorkers(
  boss: PgBoss,
  registrations: [string, (boss: PgBoss) => Promise<void>][],
  registered: Set<string>,
): Promise<void> {
  for (const [name, register] of registrations) {
    if (registered.has(name)) continue;
    await register(boss);
    registered.add(name);
  }
}

export async function startBoss(): Promise<PgBoss> {
  const boss = await ensureListening();
  if (!globalForBoss.bossStarted) {
    globalForBoss.bossRegistered ??= new Set();
    await registerAllWorkers(boss, WORKER_REGISTRATIONS, globalForBoss.bossRegistered);
    /**
     * LAST, not first.
     *
     * This latch used to be set immediately after `boss.start()`, before the
     * nine registrations below it. One of them throwing left the latch set:
     * the boot retry called `startBoss()` again, took the early return, and
     * registered NOTHING — while `enqueue()` (which also calls `startBoss()`)
     * went on filling queues nobody was working. Worse, the retry then
     * RESOLVED, so the error stopped being logged and the boot looked healed
     * while the nightly backup, the restore test, cost recompute and every
     * digest were quietly dead.
     *
     * Setting it after the registrations means a failure is retried properly
     * and stays loud. The per-name set above is what makes the retry safe —
     * `boss.work` mints a fresh worker on every call, so «idempotent» has to
     * be built, not assumed (the audit measured the assumption: a partial
     * boot left two workers on notify.telegram and every message went twice).
     */
    globalForBoss.bossStarted = true;
    logger.info('pg-boss started');
  }
  return boss;
}

/**
 * Put a job on a queue — WITHOUT becoming a worker.
 *
 * This used to call `startBoss()`, which registers every worker in the
 * process that happens to enqueue. The place that mattered is the tg-listen
 * container: a session-dead alarm there called notifyStaffTelegram →
 * enqueue → the whole fleet, and from then on TWO processes worked
 * notify.telegram (every staff message twice) and the nightly backup ran in
 * a container with no backups volume — #253's «dump into a container thrown
 * away on every deploy», resurrected by an alarm. Sending needs only
 * `boss.start()` plus the queue existing; working jobs stays the app's.
 */
/**
 * Per-job send options, for the jobs whose shape the defaults are wrong for.
 *
 * The defaults below suit every job this application had for a year: they
 * are seconds long, so five quick retries cost nothing and pg-boss's
 * fifteen-minute expiry is never in sight. The customs import is the first
 * that is neither — it reads half a million declaration rows — so it says
 * so, and nothing else has to change.
 */
export interface EnqueueOptions {
  /** How long a claimed job may run before pg-boss re-delivers it. */
  expireInSeconds?: number;
  /** Retries after the first attempt. */
  retryLimit?: number;
  /**
   * The job's own id, minted by the caller (docs/SAKKIZ-R3.md K15): a row
   * that names its job can later ask whether that job is still alive
   * (`jobState`) — «busy» is then a fact about a job, never a time window.
   */
  id?: string;
  /**
   * Seconds before the job may be claimed — the AI sotuvchi's debounce
   * (docs/AI-SOTUVCHI.md §17.3: a customer's burst of three lines is one
   * question, so the worker looks after twelve quiet seconds), and a
   * delivery that waits out Telegram's `retry_after` instead of spending a
   * retry inside it (docs/SAKKIZ-R3.md K15).
   */
  startAfter?: number;
}

/** A job's state as pg-boss keeps it; null = no such job (never sent, or pruned). */
export type JobState = 'created' | 'retry' | 'active' | 'completed' | 'failed' | 'expired' | 'cancelled';

/** The id `enqueue` was given or minted — what a caller that names its job keeps. */
export async function enqueue<T extends object>(
  name: string,
  data: T,
  options: EnqueueOptions = {},
): Promise<string | null> {
  const boss = await ensureListening();
  globalForBoss.bossQueues ??= new Set();
  if (!globalForBoss.bossQueues.has(name)) {
    // pg-boss v10 refuses a send onto a queue nobody has created. The worker
    // side creates its queues at registration; a pure sender (tg-listen) has
    // to ensure them itself. createQueue is an upsert, paid once per process.
    await boss.createQueue(name);
    globalForBoss.bossQueues.add(name);
  }
  return boss.send(name, data, { retryLimit: 5, retryBackoff: true, ...options });
}

/**
 * Where a named job stands — the archive included, so a job that finished
 * days ago reads `completed` rather than «no such job». Read-only: it starts
 * no worker (`ensureListening`, like a sender).
 */
export async function jobState(queue: string, id: string): Promise<JobState | null> {
  const boss = await ensureListening();
  const job = await boss.getJobById(queue, id, { includeArchive: true });
  return job ? (job.state as JobState) : null;
}
