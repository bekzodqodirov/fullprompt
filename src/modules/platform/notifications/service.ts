import { and, eq, gte, inArray, isNull, notInArray, sql, type SQL } from 'drizzle-orm';
import { db } from '../db/client';
import {
  clients,
  events,
  issueApprovals,
  notifications,
  permissions,
  rolePermissions,
  roles,
  tasks,
  telegramLinks,
  userRoles,
  users,
} from '../db/schema';
import { logger } from '../logger';
import { canLogInSql } from '../users/login';
import { runAutomationRules } from '../automation/service';
import { botRefused } from '../diagnostics/signals';
import { buttonsFor, type BotButton } from '../telegram/staff-bot';
import { approvalVerdictLine, fillCount, notificationLabels, textLocaleOf } from './labels';
import { isTelegramMuted } from './mutes';
import { sendsSilently } from './night';
import { arrivalAlertOf, arrivalOpensDealPicker, isReceiptArrival, receiptArrivalText } from './receipt-arrival';
import { calcPingOpenLabel } from './calc-ping';
import {
  CARD_RECLAIM_MINUTES,
  cardStepVerdict,
  NEW_CLIENT_CARD,
  noteCardOf,
  SOURCE_UNREADABLE,
  type NoteCardCursor,
} from './note-card';
import { reachOf } from './staff';
import { groupDigits, h, visibleLength } from '../telegram/format';
import { splitLabelCount } from '../text/label-count';
import { truckName } from '../text/truck-name';
import {
  botCall,
  editText,
  isBotFailure,
  isPermanentFailure,
  sendDocument,
  sendText,
  type SendResult,
} from '../telegram/send';
import { appendLine, composeStaffHtml, keyboardOf, type StaffMessage } from './staff-html';
import { retireTaskCopiesSoon, TASK_COPY_TYPES, TASK_LIST_TYPE, type TaskCopyOutcome } from './retire-tasks';

/**
 * Event → recipient rules (spec §11). Each event fans out to notification
 * rows (one per user per channel); Telegram rows are then sent by the
 * telegram worker with retry, in-app rows feed the bell.
 */

/**
 * Telegram tries this many times before a message is written off. Six
 * attempts across pg-boss's backoff is roughly a day — long enough to ride
 * out an outage, short enough that a blocked bot stops being retried.
 */
const MAX_TELEGRAM_ATTEMPTS = 6;

interface RecipientNotification {
  userId: string;
  type: string;
  /**
   * A second type this ONE row also stands for — the folded «Prixod keldi»
   * is the prixod AND its deal alarm (receipt-arrival.ts). Read where the
   * mute is read (`rowTypeFor`): the person is silenced only when they muted
   * BOTH, and the row is written under the type they still hear.
   */
  alsoType?: string;
  payload: Record<string, unknown>;
}

/**
 * The type a recipient's rows are written under, and whether Telegram stays
 * silent — the ONE place a mute is read when a row is born.
 *
 * A row with `alsoType` carries two messages' worth, so nobody loses what
 * they hear today: who ticked «Operatsiya xabarlari» and kept
 * «Ogohlantirishlar» still hears the prixod that has a deal problem (typed as
 * the alarm it is), who ticked «Ogohlantirishlar» still hears every prixod,
 * and only a person who ticked both hears nothing.
 */
export function rowTypeFor(
  muted: unknown,
  recipient: { type: string; alsoType?: string },
): { type: string; muted: boolean } {
  const ownMuted = isTelegramMuted(muted, recipient.type);
  if (!recipient.alsoType) return { type: recipient.type, muted: ownMuted };
  const alsoMuted = isTelegramMuted(muted, recipient.alsoType);
  return { type: ownMuted && !alsoMuted ? recipient.alsoType : recipient.type, muted: ownMuted && alsoMuted };
}

export async function usersWithRoles(roleCodes: string[]): Promise<string[]> {
  const rows = await db
    .select({ userId: userRoles.userId })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    // Deactivation is the only removal the app offers, and it must mean
    // removed: a logist who left the company kept receiving every alarm —
    // debt approvals with the client's name and figure on them — because the
    // recipient lists asked who holds the ROLE and never who still works
    // here. Their user_roles rows survive deactivation by design (a
    // reactivated person gets their job back), so the filter lives HERE.
    .innerJoin(users, eq(userRoles.userId, users.id))
    // `canLogIn` (0120) — a belt: a person who never signs in holds no role.
    .where(and(inArray(roles.code, roleCodes), canLogInSql()));
  return [...new Set(rows.map((r) => r.userId))];
}

/**
 * Everyone whose CURRENT grants include a permission. Resolved from
 * role_permissions, never from the seed matrix: grants have been editable
 * data since Phase 1, and a role the owner invented must be reachable too.
 */
export async function usersWithPermission(code: string): Promise<string[]> {
  const rows = await db
    .select({ userId: userRoles.userId })
    .from(userRoles)
    .innerJoin(rolePermissions, eq(userRoles.roleId, rolePermissions.roleId))
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    // Same rule as usersWithRoles above: a grant belongs to the role, but a
    // notification belongs to a person who still works here.
    .innerJoin(users, eq(userRoles.userId, users.id))
    .where(and(eq(permissions.code, code), canLogInSql()));
  return [...new Set(rows.map((r) => r.userId))];
}

/**
 * The warehouse-SCOPED holders of a permission AT one warehouse — the people
 * whose gate a truck is coming to (the reroute round, the owner's 4a: «yangi
 * sklad xodimlari»). Scoped means any warehouse-scoped role, `actorGrants`'
 * own rule («any scoped role scopes the user»), plus a `user_warehouses` row
 * for this warehouse. The unscoped — the owner, the admins, the logists — are
 * NOT here: they hear by role, and «everyone who could unload anywhere» is
 * not «the staff of this warehouse».
 */
export async function warehouseStaffWithPermission(code: string, warehouseId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: userRoles.userId })
    .from(userRoles)
    .innerJoin(rolePermissions, eq(userRoles.roleId, rolePermissions.roleId))
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .innerJoin(users, eq(userRoles.userId, users.id))
    .where(
      and(
        eq(permissions.code, code),
        canLogInSql(),
        scopedRoleSql(sql`${users.id}`),
        sql`EXISTS (SELECT 1 FROM user_warehouses wsw
                     WHERE wsw.user_id = ${users.id} AND wsw.warehouse_id = ${warehouseId}::uuid)`,
      ),
    );
  return [...new Set(rows.map((r) => r.userId))];
}

/**
 * «This person holds a warehouse-SCOPED role» — `actorGrants`' own rule (any
 * scoped role scopes the user), as one clause with two askers: the reroute's
 * permission list above and the cargo threads' staff list below.
 */
function scopedRoleSql(userId: SQL): SQL {
  return sql`EXISTS (SELECT 1 FROM user_roles wsr JOIN roles wsro ON wsro.id = wsr.role_id
                      WHERE wsr.user_id = ${userId} AND wsro.warehouse_scoped)`;
}

/**
 * The STAFF of these warehouses (round 2, E6 c / E7 b): every person who can
 * sign in (`canLogInSql`), holds a warehouse-SCOPED role, and is assigned to
 * one of them — whatever the role's grants. One row per (person, warehouse).
 * The reroute's helper above asks a PERMISSION («who unloads here»); a
 * question about cargo is for whoever WORKS there, which is what the owner
 * says when he ticks a role scoped (0049). The unscoped — the owner, the
 * admins, the logists — are not here: they hear by role. `user_warehouses`
 * has no index led by `warehouse_id`; the table is a row per assignment and
 * tiny — stated.
 */
export async function warehouseStaff(
  warehouseIds: readonly string[],
): Promise<{ userId: string; warehouseId: string }[]> {
  const ids = [...new Set(warehouseIds)];
  if (ids.length === 0) return [];
  const rows = await db.execute<{ user_id: string; warehouse_id: string }>(sql`
    SELECT DISTINCT uw.user_id::text AS user_id, uw.warehouse_id::text AS warehouse_id
      FROM user_warehouses uw
      JOIN users u ON u.id = uw.user_id
     WHERE uw.warehouse_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
       AND ${canLogInSql('u')}
       AND ${scopedRoleSql(sql`u.id`)}
  `);
  return rows.map((row) => ({ userId: row.user_id, warehouseId: row.warehouse_id }));
}

/**
 * The logists — by ROLE, the owner's word — who can OPEN the truck the
 * message links to: unscoped, or scoped at one of its two ends. A logist
 * scoped to an unrelated warehouse would be handed a link that 404s.
 */
export async function logistsForTruck(originWarehouseId: string, toWarehouseId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: userRoles.userId })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .innerJoin(users, eq(userRoles.userId, users.id))
    .where(
      and(
        eq(roles.code, 'logist'),
        canLogInSql(),
        sql`(NOT EXISTS (SELECT 1 FROM user_roles lsr JOIN roles lsro ON lsro.id = lsr.role_id
                          WHERE lsr.user_id = ${users.id} AND lsro.warehouse_scoped)
             OR EXISTS (SELECT 1 FROM user_warehouses lsw
                         WHERE lsw.user_id = ${users.id}
                           AND lsw.warehouse_id IN (${originWarehouseId}::uuid, ${toWarehouseId}::uuid)))`,
      ),
    );
  return [...new Set(rows.map((r) => r.userId))];
}

/**
 * How many staff messages actually FAILED to leave in the window (round 107,
 * the admin home's «yuborilmagan» signal). Deliberately narrower than the
 * /admin/notifications list's own marker: `muted` there includes by-design
 * settlements — a user's own mute, «telegram not linked», «user deactivated»
 * — which on this production are never zero, and a warn that never clears
 * teaches the eye to skip it. Failed, a pending row that already errored,
 * or a claim stuck in 'sending' past the reclaim window (0082) — those are
 * the three that mean somebody should look.
 *
 * And a fourth (B9): a row still PENDING a quarter of an hour after it was
 * written. The first three need a send to have been ATTEMPTED — and a dead
 * bot attempts nothing: a revoked token pauses the drain and puts every row
 * back untouched, a missing token returns before claiming one. So the day the
 * bot died, 37 messages sat pending with no error and this counter read 0.
 * Fifteen minutes is fifteen of the drain's one-minute ticks; nothing healthy
 * waits that long.
 */
export const TELEGRAM_BACKLOG_MINUTES = 15;

/**
 * «Pending past the backlog window» — the fourth clause above, in one place:
 * the problem list counts it and the bot's red line fires on it, and a second
 * copy of the fifteen minutes (it once lived in JS beside this one) is two
 * clocks for one sentence.
 */
function telegramBacklogSql(): SQL {
  return sql`(${notifications.status} = 'pending'
          AND ${notifications.createdAt} < now() - make_interval(mins => ${TELEGRAM_BACKLOG_MINUTES}))`;
}

/**
 * The ONE sentence «this staff message is a delivery problem», shared by the
 * home counter and the /admin/notifications «problems» list — so the 37 on the
 * home screen and the 37 rows behind its link are one predicate (#513; the
 * page used to keep its own copy, with `muted` in it and no window).
 */
export function telegramProblemSql(since: Date): SQL {
  return and(
    eq(notifications.channel, 'telegram'),
    gte(notifications.createdAt, since),
    sql`(${notifications.status} = 'failed'
          OR (${notifications.status} = 'pending' AND ${notifications.error} IS NOT NULL)
          OR ${telegramBacklogSql()}
          OR (${notifications.status} = 'sending' AND ${notifications.claimedAt} < now() - interval '10 minutes'))`,
  )!;
}

/** The window both the counter and the page read — one week. */
export function problemSince(sinceDays = 7, now = Date.now()): Date {
  return new Date(now - sinceDays * 86_400_000);
}

export async function notificationProblemCount(sinceDays = 7): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(notifications)
    .where(telegramProblemSql(problemSince(sinceDays)));
  return Number(row?.n ?? 0);
}

/**
 * Is the staff bot delivering at all (B9)? Everything a red line needs, and
 * nothing it would have to guess:
 *
 *  - `refused` — Telegram took the token back (401/404), recorded by the one
 *    sender every Bot API call goes through, with the moment it began;
 *  - `noToken` — this process has no token at all, read from its own
 *    environment and never stored (a test run without one must not write the
 *    company's alarm state);
 *  - `waiting` / `oldestPendingAt` — the PENDING rows of the problem list the
 *    red line links to (`telegramProblemSql` over the same week), so «N ta
 *    xabar kutmoqda» is a count of rows the reader finds behind the link and
 *    not a second, wider count of every queued row; a backlog past the window
 *    (`telegramBacklogSql`, the list's own clause) is the symptom that needs
 *    no cause to be named;
 *  - `clientWaiting` — customer notices the same dead bot is holding (their own
 *    sweep pauses on the same refusal), so the sentence can say they wait too.
 *
 * Never sent through the bot. The bot is the thing that died.
 */
export interface TelegramBotState {
  refused: { since: Date; detail: string | null } | null;
  noToken: boolean;
  waiting: number;
  oldestPendingAt: Date | null;
  clientWaiting: number;
  /** A red line is due: refused, tokenless, or a backlog past the window. */
  down: boolean;
}

export async function telegramBotState(sinceDays = 7): Promise<TelegramBotState> {
  const [refused, [queue], clientRows] = await Promise.all([
    botRefused(),
    db
      .select({
        n: sql<number>`count(*)`,
        backlog: sql<number>`count(*) FILTER (WHERE ${telegramBacklogSql()})`,
        oldest: sql<string | null>`min(${notifications.createdAt})`,
      })
      .from(notifications)
      .where(and(telegramProblemSql(problemSince(sinceDays)), eq(notifications.status, 'pending'))),
    db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM client_notices
       WHERE status = 'pending'
         AND send_after < now() - make_interval(mins => ${TELEGRAM_BACKLOG_MINUTES})`),
  ]);
  const noToken = !process.env.TELEGRAM_BOT_TOKEN;
  // Raw aggregates come back as TEXT (#923): through Date before any maths.
  const oldestPendingAt = queue?.oldest ? new Date(queue.oldest) : null;
  return {
    refused,
    noToken,
    waiting: Number(queue?.n ?? 0),
    oldestPendingAt,
    clientWaiting: Number(clientRows[0]?.n ?? 0),
    down: refused !== null || noToken || Number(queue?.backlog ?? 0) > 0,
  };
}

/**
 * An office count press (0112) names who pressed; that person made the
 * deviation on purpose and needs no alarm about it. An event without the
 * field — every phone scan, every event written before — reaches everyone,
 * as it always did (#688's rule).
 */
function withoutPresser(userIds: string[], payload: Record<string, unknown>): string[] {
  const presser = typeof payload.presserId === 'string' ? payload.presserId : null;
  return presser ? userIds.filter((id) => id !== presser) : userIds;
}

async function buildRecipients(event: {
  type: string;
  payload: Record<string, unknown>;
}): Promise<RecipientNotification[]> {
  switch (event.type) {
    case 'ReceiptConfirmed': {
      const clientId = event.payload.clientId as string | null;
      if (!clientId) return [];
      const client = await db.query.clients.findFirst({ where: eq(clients.id, clientId) });
      if (!client) return [];
      const seller = client.salesManagerId;
      // The client's code and name ride on EVERY copy — the admins' one too:
      // the event's own payload carries neither.
      const payload = { ...event.payload, clientCode: client.clientCode, clientName: client.name };
      // The deal alarm this prixod stands for (receipt-arrival.ts) — null for
      // an event written before the fold, a priced prixod and the claim door,
      // which all go to the seller alone exactly as they always did.
      const alert = arrivalAlertOf(event.payload);
      if (!alert) return seller ? [{ userId: seller, type: 'ReceiptConfirmed', payload }] : [];
      // ONE row for the seller where there used to be the prixod and then its
      // alarm. And the alarm's own promise is kept: it «is worth nothing
      // unless it reaches somebody who can act on it WHILE the cargo is still
      // in China», so when nobody is there to hear it — no seller, one who no
      // longer works here, one whose Telegram was never linked — the admins
      // hear it, typed as the alarm it is. A MUTE is the person's own choice
      // and never falls back.
      const rows: RecipientNotification[] = seller
        ? [{ userId: seller, type: 'ReceiptConfirmed', alsoType: alert, payload }]
        : [];
      const heard = seller ? (await reachOf([seller], 'ReceiptConfirmed')).get(seller) !== 'no_chat' : false;
      if (!heard) {
        const admins = await usersWithRoles(['admin', 'super_admin']);
        // WHY it came to them, on their copy alone. Before the fold an admin
        // received this alarm only for a seller-less client, so «this one is
        // mine» was implied by its arrival; now it also comes for a client
        // whose card names a seller — and an admin who opens the client, sees
        // a seller and assumes that seller was told leaves the cargo unpriced.
        const [named] = seller
          ? await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, seller)).limit(1)
          : [];
        const theirs = { ...payload, sellerReach: seller ? 'no_chat' : 'none', sellerName: named?.fullName ?? null };
        for (const userId of admins) if (userId !== seller) rows.push({ userId, type: alert, payload: theirs });
      }
      return rows;
    }
    // Price control (docs/DEALS.md). The alert is worth nothing unless it
    // reaches somebody who can act on it WHILE the cargo is still in China, so
    // it goes to the deal's owner if it has one, otherwise to the client's
    // sales manager — never broadcast, because a list of somebody else's
    // pricing problems is a message people learn to swipe away.
    // «Attach it» rides the same road as «price it» (round 107, item 3): the
    // deal exists, the receipt just was not linked — same seller, same
    // fallback to the admins when the client has no seller.
    case 'UnlinkedCargo':
    case 'UnquotedCargo':
    case 'DealDeviation':
    case 'DealDeferralEnded': {
      // Folded into the prixod's own row (receipt-arrival.ts): the event is
      // still written — the owner's rules hear it — and tells nobody twice.
      // Only an event that SAYS so; one queued from before the fold, and the
      // two deal alarms that are no prixod's, go out as they always did.
      if (event.payload.folded === true && event.type !== 'DealDeviation' && event.type !== 'DealDeferralEnded') {
        return [];
      }
      const clientId = event.payload.clientId as string | null;
      if (!clientId) return [];
      const client = await db.query.clients.findFirst({ where: eq(clients.id, clientId) });
      const owner = (event.payload.ownerId as string | null) ?? client?.salesManagerId ?? null;
      if (!owner) {
        // A client with nobody assigned would otherwise lose the alert
        // silently — which is the very failure this feature exists to stop.
        const userIds = await usersWithRoles(['admin', 'super_admin']);
        return userIds.map((userId) => ({ userId, type: event.type, payload: event.payload }));
      }
      return [
        {
          userId: owner,
          type: event.type,
          payload: {
            ...event.payload,
            clientCode: client?.clientCode,
            clientName: client?.name,
          },
        },
      ];
    }
    case 'UnknownCargoReceived': {
      const userIds = await usersWithRoles(['logist', 'admin', 'super_admin']);
      return userIds.map((userId) => ({
        userId,
        type: 'UnknownCargoReceived',
        payload: event.payload,
      }));
    }
    // UZ side: arrival summary and issue confirmations go to the client's
    // sales manager with a shareable client-message draft (spec 6.6/6.7).
    case 'ReadyForPickup':
    case 'BoxIssued': {
      const clientId = event.payload.clientId as string | null;
      if (!clientId) return [];
      const client = await db.query.clients.findFirst({ where: eq(clients.id, clientId) });
      if (!client?.salesManagerId) return [];
      return [
        {
          userId: client.salesManagerId,
          type: event.type,
          payload: { ...event.payload, clientCode: client.clientCode, clientName: client.name },
        },
      ];
    }
    // Plan verdict, not-on-plan and unload discrepancies go to logists (spec §11).
    case 'PlanApproved':
    case 'PlanChangesRequested':
    case 'MissingInTransit':
    // Inventory result goes to the owner/admins (owner's answer: the
    // warehouse manager decides, the boss gets the Telegram).
    case 'InventoryCompleted': {
      const userIds = await usersWithRoles(['logist', 'admin', 'super_admin']);
      return userIds.map((userId) => ({ userId, type: event.type, payload: event.payload }));
    }
    case 'UndocumentedTransfer': {
      const userIds = await usersWithRoles(['logist', 'admin', 'super_admin']);
      return withoutPresser(userIds, event.payload).map((userId) => ({
        userId,
        type: event.type,
        payload: event.payload,
      }));
    }
    case 'BoxScannedOnLoad': {
      if (!event.payload.addedOnSpot) return [];
      const userIds = await usersWithRoles(['logist', 'admin', 'super_admin']);
      return withoutPresser(userIds, event.payload).map((userId) => ({
        userId,
        type: event.type,
        payload: event.payload,
      }));
    }
    // An office count found fewer cartons than the truck carried (0112, the
    // owner's Q6c: «menga va logistga darrov»). Him and the logists — by ROLE,
    // his words — never the person who pressed, who already knows. The text
    // is composed where the cargo lives (wms) and arrives finished.
    case 'CountShortfall': {
      const userIds = await usersWithRoles(['super_admin', 'logist']);
      return withoutPresser(userIds, event.payload).map((userId) => ({
        userId,
        type: event.type,
        payload: event.payload,
      }));
    }
    // Phase 6: the request reaches everyone who may decide it; the decision
    // reaches exactly the person who asked. The request names its own
    // recipients (0104), and since 0114 they are exactly the people the
    // decision's own predicate admits — `approvalRecipients` = `mayGrantDebt`
    // over the grant holders (the owner's 2a: the client's seller, the admin,
    // the accountant) — computed where the money rule lives (wms), because
    // platform must not import it. An event written before 0104 carries no
    // list and reaches every holder, as it always did.
    case 'DebtApprovalRequested': {
      const named = event.payload.recipientIds;
      const userIds = Array.isArray(named)
        ? named.filter((id): id is string => typeof id === 'string')
        : await usersWithPermission('finance.debt_override');
      return userIds.map((userId) => ({ userId, type: event.type, payload: event.payload }));
    }
    case 'DebtApprovalDecided': {
      const requestedBy = event.payload.requestedBy as string | null;
      if (!requestedBy) return [];
      return [{ userId: requestedBy, type: event.type, payload: event.payload }];
    }
    // Round 107: the rasxod xabari reaches everyone who may enter the
    // expense — minus the reporter, when an admin reports their own (round
    // 36's exceptUserId, one layer down) — and the decision reaches exactly
    // the reporter.
    case 'ExpenseRequested': {
      const requestedBy = event.payload.requestedBy as string | null;
      const userIds = await usersWithPermission('finance.expenses');
      return userIds
        .filter((userId) => userId !== requestedBy)
        .map((userId) => ({ userId, type: event.type, payload: event.payload }));
    }
    case 'ExpenseRequestDecided': {
      const requestedBy = event.payload.requestedBy as string | null;
      if (!requestedBy) return [];
      return [{ userId: requestedBy, type: event.type, payload: event.payload }];
    }
    // The reroute round (the owner's 4a): the NEW warehouse's own staff
    // («endi sizga keladi», with what is coming), the logists by role (who can
    // open the card), and — when an earlier reroute had told a warehouse «it
    // is coming to you» — that warehouse's staff, «endi sizga kelmaydi». One
    // row per person, worded for their part (`audience`, precedence to > from
    // > logist); never the person who pressed. The originally planned
    // warehouse is NOT told (a question to the owner), and neither is anyone
    // outside these three.
    case 'BatchRerouted': {
      const p = event.payload;
      const toId = typeof p.toWarehouseId === 'string' ? p.toWarehouseId : null;
      const fromId = typeof p.fromWarehouseId === 'string' ? p.fromWarehouseId : null;
      const originId = typeof p.originWarehouseId === 'string' ? p.originWarehouseId : null;
      if (!toId || !originId) return [];
      const [to, from, logist] = await Promise.all([
        warehouseStaffWithPermission('scan.unload', toId),
        p.fromWasTold === true && fromId
          ? warehouseStaffWithPermission('scan.unload', fromId)
          : Promise.resolve([] as string[]),
        logistsForTruck(originId, toId),
      ]);
      const audience = new Map<string, 'to' | 'from' | 'logist'>();
      for (const id of logist) audience.set(id, 'logist');
      for (const id of from) audience.set(id, 'from');
      for (const id of to) audience.set(id, 'to');
      return withoutPresser([...audience.keys()], p).map((userId) => ({
        userId,
        type: event.type,
        payload: { ...p, audience: audience.get(userId) },
      }));
    }
    default:
      return [];
  }
}

/**
 * Render the Telegram message text in the RECIPIENT's language.
 *
 * Every staff message is rendered once per reader, so a warehouse manager
 * working in Uzbek and an accountant working in English get the same event in
 * their own words. The client-facing drafts inside ReadyForPickup stay as they
 * are: the manager forwards those to the client, and the client's language has
 * nothing to do with the manager's.
 */
export function renderTelegramText(
  type: string,
  payload: Record<string, unknown>,
  locale?: string | null,
): string {
  const L = notificationLabels(locale);
  const appUrl = process.env.APP_URL ?? '';
  const lots =
    (payload.lots as {
      letter: string;
      productNameZh: string;
      productNameRu: string | null;
      boxCount: number;
      totalWeightKg: number;
      totalVolumeM3: number;
    }[]) ?? [];
  const lotLines = lots
    .map(
      (l) =>
        `${l.letter} — ${l.productNameZh}${l.productNameRu ? ` (${l.productNameRu})` : ''}: ${l.boxCount} ${L.boxesShort}, ${l.totalWeightKg} ${L.kg}, ${l.totalVolumeM3} ${L.m3}`,
    )
    .join('\n');
  const link = `${appUrl}/receipts/${payload.receiptId}`;
  const codes = capCodes((payload.shortCodes as string[] | undefined) ?? [], L.andMore);

  /**
   * A digest carries its own text and that text IS the message.
   *
   * Checked BEFORE the switch, not as one more case: a digest is composed per
   * recipient from rows no case here could reproduce, so every digest that
   * will ever be written needs this branch. `DailyDigest` had a case; the two
   * CRM digests shipped without one and every reader got the literal string
   * "CrmFollowUps" followed by a link to /receipts/undefined.
   */
  const preRendered = typeof payload.text === 'string' ? payload.text.trim() : '';
  if (preRendered) return preRendered;

  // «Prixod keldi» — the one message of a prixod, under whichever of its
  // three types the row was written (receipt-arrival.ts). Keyed on the
  // payload's `dealState` and nothing else, so every row written before the
  // fold falls through to the cases below and reads as it always did.
  if (isReceiptArrival(type, payload)) return receiptArrivalText(payload, L, appUrl);

  switch (type) {
    case 'ReceiptConfirmed': {
      // The deal marker (round 107, item 3): the owner reads the prixod
      // message and wants to see «bitimi yo'q» right there. Strict === false,
      // so the years of events that predate the field render exactly as they
      // always did (#688's Array.isArray rule).
      const dealMark =
        payload.dealLinked === false
          ? Array.isArray(payload.openDealCodes) && payload.openDealCodes.length > 0
            ? `📎 ${L.unlinkedMark}\n`
            : `⚠️ ${L.noDealMark}\n`
          : '';
      return (
        `📥 ${L.receiptConfirmed} ${payload.number}\n` +
        `${L.client}: ${payload.clientCode} (${payload.clientName})\n` +
        dealMark +
        `${L.warehouse}: ${payload.warehouseCode}\n\n${lotLines}\n\n${link}`
      );
    }
    case 'UnknownCargoReceived':
      return (
        `❓ ${L.unknownCargo} ${payload.number}\n` +
        (payload.unclaimedMarking ? `${L.marking}: ${payload.unclaimedMarking}\n` : '') +
        `${L.warehouse}: ${payload.warehouseCode}\n\n${lotLines}\n\n${link}`
      );
    // The deal exists and the receipt was not linked to it — the seller's job
    // is one tap on the receipt card, and the message says which deals are
    // open so they know it is an attach, not a pricing exercise (round 107).
    case 'UnlinkedCargo': {
      const openCodes = Array.isArray(payload.openDealCodes)
        ? (payload.openDealCodes as string[]).join(', ')
        : '';
      return (
        `📎 ${L.unlinkedCargo} — ${payload.number}\n` +
        `${L.client}: ${payload.clientCode} (${payload.clientName})\n` +
        `${L.warehouse}: ${payload.warehouseCode}\n` +
        `${payload.volumeM3} ${L.m3} · ${payload.weightKg} ${L.kg} · ${payload.boxCount} ${L.boxesShort}\n` +
        (openCodes ? `${L.openDealsWord}: ${openCodes}\n` : '') +
        `\n${L.attachDeal}\n${link}`
      );
    }
    // Cargo that landed with no agreed price — the single biggest source of
    // "it came out expensive" arguments, caught while it is still in China.
    case 'UnquotedCargo':
      return (
        `💰❓ ${L.unquotedCargo} — ${payload.number}\n` +
        `${L.client}: ${payload.clientCode} (${payload.clientName})\n` +
        `${L.warehouse}: ${payload.warehouseCode}\n` +
        `${payload.volumeM3} ${L.m3} · ${payload.weightKg} ${L.kg} · ${payload.boxCount} ${L.boxesShort}\n\n` +
        `${L.setPrice}\n${link}`
      );
    // Quoted, but the cargo is more than the threshold away from the quote.
    case 'DealDeviation': {
      const pct = Number(payload.worstPct ?? 0);
      const sign = pct > 0 ? '+' : '';
      return (
        `⚖️ ${L.dealDeviation} — ${payload.dealCode}\n` +
        `${L.client}: ${payload.clientCode} (${payload.clientName})\n` +
        `${L.quoted}: ${payload.quotedVolumeM3 ?? '—'} ${L.m3} · ${payload.quotedWeightKg ?? '—'} ${L.kg}` +
        (payload.quotedAmount ? ` · ${payload.quotedAmount} ${payload.quotedCurrency ?? ''}` : '') +
        `\n${L.actual}: ${payload.actualVolumeM3} ${L.m3} · ${payload.actualWeightKg} ${L.kg}` +
        ` (${sign}${pct.toFixed(1)} %)\n` +
        (payload.suggestedAmount !== null && payload.suggestedAmount !== undefined
          ? `${L.suggested}: ${payload.suggestedAmount} ${payload.quotedCurrency ?? ''}\n`
          : '') +
        `\n${appUrl}/bitimlar/${payload.dealId}`
      );
    }
    case 'DealDeferralEnded':
      return (
        `⏰ ${L.deferralEnded} — ${payload.dealCode}\n` +
        `${payload.reason === 'all_arrived' ? L.allBoxesArrived : L.datePassed}\n\n` +
        `${appUrl}/bitimlar/${payload.dealId}`
      );
    case 'PlanApproved':
      return `✅ ${L.planApproved} ${payload.batchCode}\n${appUrl}/batches/${payload.batchId}`;
    case 'PlanChangesRequested':
      return (
        `✏️ ${L.planChanges} (v${payload.versionNo})\n` +
        (payload.comment ? `${L.comment}: ${payload.comment}\n` : '') +
        `${appUrl}/plans/${payload.planId}`
      );
    case 'BoxScannedOnLoad':
      return (
        `🚨 ${L.offPlanLoaded} ${payloadTruck(payload)}\n` +
        `${countLotLine(payload.lot) ?? `${L.boxesLine}: ${codes}`}\n` +
        (payload.reason ? `${L.reason}: ${payload.reason}\n` : '') +
        `${appUrl}/batches/${payload.batchId}`
      );
    case 'UndocumentedTransfer':
      return (
        `📦❗ ${L.undocumented} ${payloadTruck(payload)}\n` +
        `${countLotLine(payload.lot) ?? `${L.boxesLine}: ${codes}`}\n` +
        (payload.reason ? `${L.reason}: ${payload.reason}\n` : '') +
        `${appUrl}/batches/${payload.batchId}`
      );
    case 'MissingInTransit': {
      // Per lot when the event names its lots (0112): an office count closes
      // a truck whose missing cartons carry no sticker to list by code.
      const missingLots = Array.isArray(payload.lots)
        ? (payload.lots as unknown[])
            .map((lot) => countLotLine(lot, false))
            .filter((l): l is string => !!l)
        : [];
      const body =
        missingLots.length > 0
          ? missingLots.slice(0, 12).join('\n') +
            (missingLots.length > 12 ? `\n${fillCount(L.andMore, missingLots.length - 12)}` : '')
          : `${L.boxesLine}: ${codes}`;
      return (
        `🔍 ${L.missingInTransit} ${payloadTruck(payload)}\n` +
        `${body}\n` +
        `${appUrl}/batches/${payload.batchId}`
      );
    }
    case 'InventoryCompleted': {
      const moved = (payload.moved as string[] | undefined) ?? [];
      const lost = (payload.lost as string[] | undefined) ?? [];
      return (
        `📋 ${L.inventoryAt} ${payload.warehouseCode}\n` +
        `${L.scanned}: ${payload.scanned}\n` +
        (moved.length ? `↩️ ${L.movedHere}: ${capCodes(moved, L.andMore)}\n` : '') +
        (lost.length ? `❌ ${L.markedLost}: ${capCodes(lost, L.andMore)}\n` : '') +
        (!moved.length && !lost.length ? `✅ ${L.noDiscrepancies}\n` : '') +
        `${appUrl}/dashboard`
      );
    }
    case 'ReadyForPickup':
      // The second half is the ready client-message draft (uz + ru) the
      // manager forwards as-is (owner's Q5 wording: arrived, being cleared).
      return (
        `📦 ${L.cargoArrived} ${payload.clientCode} (${payload.clientName}) ${L.arrivedWord}: ${payload.boxCount} ${L.boxesShort} · ${L.warehouse} ${payload.warehouseCode} · ${L.batchWord} ${payloadTruck(payload)}\n\n` +
        `— ${L.forTheClient} (uz):\nAssalomu alaykum! ${payload.clientCode} kodli yukingiz (${payload.boxCount} karobka) ${payload.warehouseCode} omboriga yetib keldi. Rasmiylashtiruv tugagach olib ketish vaqtini kelishamiz.\n\n` +
        `— ${L.forTheClient} (ru):\nЗдравствуйте! Ваш груз с кодом ${payload.clientCode} (${payload.boxCount} кор.) прибыл на склад ${payload.warehouseCode}. Согласуем выдачу после оформления.`
      );
    case 'BoxIssued':
      return (
        `🤝 ${L.issuedTo} ${payload.clientCode} (${payload.clientName}): ${payload.boxCount} ${L.boxesShort}` +
        // Only events emitted since round 100 carry the totals.
        (payload.weightKg !== undefined
          ? ` · ${round(Number(payload.weightKg))} ${L.kg} · ${round(Number(payload.volumeM3))} ${L.m3}`
          : '') +
        ` · ${L.warehouse} ${payload.warehouseCode}\n` +
        `${L.receivedBy}: ${payload.personName}${payload.personPhone ? ` (${payload.personPhone})` : ''}` +
        (payload.remaining ? `\n${L.leftInStock}: ${payload.remaining} ${L.boxesShort}` : '')
      );
    case 'DebtApprovalRequested': {
      // 0104: the title names the question(s) asked, and the debt line prints
      // only for a debt — a price-only request never reads «Qarz: $0.00». An
      // event without `reasons` (every row before 0104) renders exactly as it
      // always did.
      const reasons = payload.reasons as string | undefined;
      const title =
        reasons === 'price'
          ? L.unpricedApprovalRequested
          : reasons === 'both'
            ? L.issueApprovalRequested
            : L.debtApprovalRequested;
      const showDebt = reasons === undefined || (reasons !== 'price' && Number(payload.blockingDebtUsd) > 0.009);
      const unpriced = (
        (payload.unpriced as { number: string; trucks: unknown; boxes: number }[] | undefined) ?? []
      ).map((r) => ({ ...r, trucks: approvalTrucks(r.trucks) }));
      const more = Number(payload.unpricedMore ?? 0);
      return (
        `🔐 ${title}\n` +
        `${L.client}: ${payload.clientCode} (${payload.clientName}) · ${L.warehouse} ${payload.warehouseCode}\n` +
        (showDebt ? `${L.debtLine}: $${payload.blockingDebtUsd}\n` : '') +
        (unpriced.length
          ? `💰 ${L.unpricedLine}:\n` +
            unpriced
              .map((r) => `  ${r.number}${r.trucks ? ` (${r.trucks})` : ''} · ${r.boxes} ${L.boxesShort}`)
              .join('\n') +
            (more > 0 ? `\n  … +${more}` : '') +
            '\n'
          : '') +
        `${L.requestedByWord}: ${payload.requestedByName}` +
        (payload.note ? `\n${L.comment}: ${payload.note}` : '') +
        `\n\n${appUrl}/approvals`
      );
    }
    case 'DebtApprovalDecided': {
      // One home for the verdict's words (round C): the deciders' own copies
      // are closed with the same line once the question is settled.
      return (
        `${approvalVerdictLine(
          {
            verdict: payload.verdict === 'approved' ? 'approved' : 'refused',
            reasons: payload.reasons as string | undefined,
          },
          locale,
        )}\n` +
        `${L.client}: ${payload.clientCode} (${payload.clientName})\n` +
        `${L.decidedByWord}: ${payload.decidedByName}` +
        (payload.note ? `\n${L.comment}: ${payload.note}` : '') +
        `\n\n${appUrl}/issue`
      );
    }
    // Round 107: the rasxod xabari and its answer.
    // 0101: a report from /profile names no warehouse — its heading says
    // «from a colleague» instead of printing «— null» — and an own-pocket
    // one says so, because it books a DEBT to the reporter, not cash.
    case 'ExpenseRequested':
      return (
        `💸 ${payload.warehouseCode ? `${L.expenseRequested} — ${payload.warehouseCode}` : L.expenseRequestedStaff}\n` +
        `${L.requestedByWord}: ${payload.requesterName}\n` +
        `${payload.amount} ${payload.currency}${payload.paidBySelf ? ` — 👤 ${L.expensePaidBySelf}` : ''}\n` +
        `${payload.note}\n\n${appUrl}/accounting/expenses`
      );
    case 'ExpenseRequestDecided':
      return payload.verdict === 'rejected'
        ? `⛔ ${L.expenseRejected}\n${payload.amount} ${payload.currency} — ${payload.note}\n` +
            `${L.comment}: ${payload.rejectReason}`
        : `✅ ${L.expenseEntered}\n${payload.amount} ${payload.currency} — ${payload.note}`;
    // The reroute round. Per reader, and never with an arrow BETWEEN the two
    // warehouses: «A → B» is origin → destination everywhere in this app, so
    // «TAS1 → AND» read at AND said «a truck from Tashkent». The receiving
    // gate is told what it needs to act without opening anything: how much,
    // from where, which plate. The withdrawn warehouse gets no link — the
    // card is no longer theirs to open.
    case 'BatchRerouted': {
      const num = (v: unknown) => groupDigits(Number(v ?? 0));
      const head = `${payload.batchCode}`;
      const route = `${L.route}: ${payload.originCode} → ${payload.toCode}`;
      const cargo = `📦 ${num(payload.cartons)} ${L.boxesShort} · ${num(payload.m3)} ${L.m3} · ${num(payload.kg)} ${L.kg}`;
      const plate = payload.plate ? `\n🚛 ${payload.plate}` : '';
      const why = payload.reason ? `\n${L.reason}: ${payload.reason}` : '';
      const who = payload.presserName ? `\n${L.changedBy}: ${payload.presserName}` : '';
      const cardLink = `\n${appUrl}/batches/${payload.batchId}`;
      if (payload.audience === 'from') {
        return `↩️ ${head}: ${L.rerouteNotComing} — ${L.rerouteNow}: ${payload.toCode}${why}${who}`;
      }
      if (payload.audience === 'to') {
        return (
          `↪️ ${head}: ${L.rerouteComingToYou} (${payload.toCode})\n` +
          `${L.rerouteBefore}: ${payload.fromCode}\n${route}\n${cargo}${plate}${why}${who}${cardLink}`
        );
      }
      return (
        `↪️ ${head}: ${L.rerouteChanged}\n` +
        `${L.rerouteNow}: ${payload.toCode} · ${L.rerouteBefore}: ${payload.fromCode}\n` +
        `${route}\n${cargo}${plate}${why}${who}${cardLink}`
      );
    }
    case 'RestoreTestFailed':
      return `🆘 ${L.restoreFailed}\n${payload.error}\n${L.restoreCheck}`;
    // Without this case the most important alert in the system fell to the
    // default below and reached the owner's phone as the literal word
    // "BackupFailed" and a URL — with `payload.error`, the one thing that
    // says WHAT broke, dropped on the floor. A nightly backup that did not
    // happen is not something to find out about from a bare event name.
    case 'BackupFailed':
      return `🆘 ${L.backupFailed}\n${payload.error ?? ''}\n${L.backupCheck}`;
    default:
      // No case and no pre-rendered text. Say what happened and point at the
      // app — never at `/receipts/undefined`, which is what this branch used
      // to send for every event that had no receipt.
      return payload.receiptId ? `${type}\n${link}` : `${type}\n${appUrl}`;
  }
}

/**
 * Box codes in a staff message, at most thirty and then the COUNT of the
 * rest. An uncapped list is the one way these texts outgrew 4096 characters,
 * and Telegram refuses such a message whole — a truck with two hundred
 * unplanned cartons produced an alarm nobody ever received (round C).
 */
const CODES_SHOWN = 30;
/**
 * One lot of an office count (0112): `{label, product, n}` → «GS777-A ·
 * kurtka: +3» for cartons beyond the plan, «… : 3» for cartons missing.
 * Anything else — every event that predates the field — is null,
 * and the caller prints its codes line as it always did (#688).
 *
 * A lot with a tarkib is named by its label, which ends in a count of its
 * own («Клавиатура +2» — the first good and two more, 2026-11-10). Bare, the
 * line read «… · Клавиатура +2: +3»: two counts side by side, and the first
 * one looks like part of the sum. Such a name is QUOTED, so «+2» stays
 * inside the name and the figure after the colon is the only count of
 * cartons on the line. A name with no count prints exactly as it always did.
 */
function countLotLine(lot: unknown, extra = true): string | null {
  if (!lot || typeof lot !== 'object') return null;
  const { label, product, n } = lot as { label?: unknown; product?: unknown; n?: unknown };
  if (typeof label !== 'string' || typeof n !== 'number') return null;
  const name = typeof product === 'string' ? product.trim() : '';
  const goods = name ? ` · ${splitLabelCount(name).count === null ? name : `«${name}»`}` : '';
  return `${label}${goods}: ${extra && n > 0 ? '+' : ''}${n}`;
}

function capCodes(codes: string[], andMore: string): string {
  if (codes.length <= CODES_SHOWN) return codes.join(', ');
  return `${codes.slice(0, CODES_SHOWN).join(', ')} ${fillCount(andMore, codes.length - CODES_SHOWN)}`;
}

/** Two decimals, without a trailing `.00` on a whole number. */
function round(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * The truck a frozen payload names, with its plate beside it — «TAS-012
 * [01A123BC]» (the owner, 2026-12-10). The plate rides in its OWN field,
 * `batchPlate`, written by every emit site; `batchCode` stays the bare code
 * the rules, the links and the tests read. A row written before the field
 * existed has none and prints the bare code exactly as it always did — and,
 * because the payload is frozen when the event happens, a plate typed on the
 * Mashina tab afterwards does not reach a message about that event.
 */
function payloadTruck(payload: Record<string, unknown>): string {
  const plate = typeof payload.batchPlate === 'string' ? payload.batchPlate : null;
  return truckName(String(payload.batchCode), plate);
}

/**
 * The trucks of one unpriced prixod in a debt approval. Since 2026-12-10 the
 * request freezes them as `{code, plate}[]` and the plate is printed here; an
 * event written before that froze them as one joined string of codes, which
 * prints as it always did.
 */
function approvalTrucks(trucks: unknown): string {
  if (typeof trucks === 'string') return trucks;
  if (!Array.isArray(trucks)) return '';
  return trucks
    .filter((t): t is { code: unknown; plate?: unknown } => !!t && typeof t === 'object' && 'code' in t)
    .map((t) => truckName(String(t.code), typeof t.plate === 'string' ? t.plate : null))
    .join(', ');
}

/**
 * Fan out unprocessed events into notification rows. Called by the events
 * worker. Drains in batches until the backlog is empty (bounded), because a
 * backlog deeper than one batch used to advance only 50 events per MINUTE —
 * an hour of silence after any burst.
 */
export async function processPendingEvents(): Promise<number> {
  let created = 0;
  for (let batch = 0; batch < 40; batch++) {
    const processed = await processEventBatch();
    created += processed.created;
    if (!processed.full) break;
  }
  return created;
}

/**
 * Take the oldest unprocessed event, atomically — `claimNext`'s shape, one
 * table over.
 *
 * This used to be a plain `SELECT … WHERE processed_at IS NULL LIMIT 50`, with
 * the row marked processed only AFTER it had been handled. Two drains
 * overlapping therefore read the SAME rows and both fanned them out, and the
 * drains overlap routinely: a pg-boss sweep runs every minute and every CRM
 * action kicks `JOB_PROCESS_EVENTS` the moment somebody moves a card. The
 * visible consequence is a phase-7 rule firing twice — one stage move, two
 * identical tasks, or the same Telegram message to the same person twice.
 *
 * `FOR UPDATE SKIP LOCKED` inside the subquery is what makes two drains SPLIT
 * the work instead of duplicating it, and the claim must be the UPDATE itself:
 * a read followed by a write is two statements with a gap, and the gap is
 * where the second drain reads the same id.
 *
 * ONE row per claim, not fifty. The claim marks the event processed BEFORE it
 * is handled, so a crash mid-event loses that event's notifications — at one
 * row that is a single missed message, where a fifty-row claim would lose a
 * whole batch. The alternative (a separate `claimed_at` column plus a
 * releasing sweep) buys at-least-once delivery for a migration and a second
 * failure mode, and duplicate tasks are the complaint that exists.
 */
async function claimNextEvent(): Promise<typeof events.$inferSelect | null> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    UPDATE events SET processed_at = now()
    WHERE id = (
      SELECT id FROM events
      WHERE processed_at IS NULL
      ORDER BY id
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, type, payload, entity_type, entity_id, actor_id
  `);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    payload: row.payload,
    entityType: row.entity_type,
    entityId: row.entity_id,
    actorId: row.actor_id,
  } as typeof events.$inferSelect;
}

async function processEventBatch(): Promise<{ created: number; full: boolean }> {
  // Claimed one at a time and processed as they come, so this loop is a work
  // QUEUE rather than a snapshot: a second drain running beside it takes the
  // rows this one has not reached, and neither sees the other's.
  const pending: (typeof events.$inferSelect)[] = [];
  for (let i = 0; i < 50; i++) {
    const next = await claimNextEvent();
    if (!next) break;
    pending.push(next);
  }

  let created = 0;
  for (const event of pending) {
    const recipients = await buildRecipients({
      type: event.type,
      payload: event.payload as Record<string, unknown>,
    });
    for (const recipient of recipients) {
      const user = await db.query.users.findFirst({
        columns: { mutedNotificationTypes: true },
        where: eq(users.id, recipient.userId),
      });
      // Both rows under ONE type — the one this person still hears.
      const row = rowTypeFor(user?.mutedNotificationTypes, recipient);
      const userMuted = row.muted;
      // In-app bell row
      await db.insert(notifications).values({
        userId: recipient.userId,
        eventId: event.id,
        channel: 'in_app',
        type: row.type,
        payload: recipient.payload,
        status: 'sent',
        sentAt: new Date(),
      });
      // Telegram row (pending → sent by the telegram worker)
      const link = await db.query.telegramLinks.findFirst({
        where: and(
          eq(telegramLinks.userId, recipient.userId),
          eq(telegramLinks.status, 'linked'),
        ),
      });
      await db.insert(notifications).values({
        userId: recipient.userId,
        eventId: event.id,
        channel: 'telegram',
        type: row.type,
        payload: recipient.payload,
        status: link && !userMuted ? 'pending' : 'muted',
        error: userMuted ? 'muted by user' : link ? null : 'telegram not linked',
      });
      created += 1;
    }
    // The CUSTOMER hears nothing from here since round C: «qabul qilindi» and
    // «berildi» are claimed `client_notices` rows written with the fact and
    // sent by the notices sweep (wms/notices/client-claims.ts).
    // Phase 7: the owner's rules hear the same event, fenced so a broken
    // rule can neither kill the fan-out nor leave the event unprocessed.
    try {
      await runAutomationRules({
        type: event.type,
        payload: event.payload as Record<string, unknown>,
        entityType: event.entityType,
        entityId: event.entityId,
        actorId: event.actorId,
      });
    } catch (err) {
      logger.error({ err, eventId: String(event.id) }, 'automation run failed');
    }
    // Round 26: linked cargo drives the deal funnel. The wms engine is
    // reached the way startBoss reaches wms workers — a dynamic import,
    // because platform never imports wms statically. Fenced the same as the
    // rules: a stuck funnel must not block the fan-out.
    try {
      const { runDealAutoStage } = await import('../../wms/deals/auto-stage');
      await runDealAutoStage({
        type: event.type,
        payload: event.payload as Record<string, unknown>,
        entityType: event.entityType,
        entityId: event.entityId,
        actorId: event.actorId,
      });
    } catch (err) {
      logger.error({ err, eventId: String(event.id) }, 'deal auto-stage failed');
    }
    // 0134: a won lead and a new client's first cargo are praised in the
    // staff group. The same crossing and the same fence: a group that cannot
    // be written to must not block anybody's notification.
    try {
      const { runCelebrations } = await import('../../wms/staff/celebrate');
      await runCelebrations({
        type: event.type,
        payload: event.payload as Record<string, unknown>,
        actorId: event.actorId,
      });
    } catch (err) {
      logger.error({ err, eventId: String(event.id) }, 'staff-group celebration failed');
    }
    // Already marked processed by the claim above — see `claimNextEvent`.
  }
  return { created, full: pending.length === 50 };
}

/** Send all pending Telegram notifications. Called by the telegram worker. */
/**
 * Put back what a dead drain took.
 *
 * A claimed row whose drain crashed before settling would sit in 'sending'
 * for ever; ten minutes is far beyond any real batch. The attempt is counted
 * here — the send may or may not have happened, and counting it is what
 * stops a crash-looping process from re-sending the same row without limit.
 * A row already out of attempts goes terminal instead of back in the queue,
 * or it would be re-claimed and re-parked nightly for ever.
 *
 * A new-client card comes back sooner (`CARD_RECLAIM_MINUTES`, review
 * FR1-1): one a dead drain left part-way holds its seller's other rows back
 * (`cardsPartWayElsewhere`), and the drain keeps a live card's `claimed_at`
 * fresh after every step, so the shorter window only ever finds a dead one.
 */
export async function reclaimStaleTelegram(): Promise<void> {
  await db.execute(sql`
    UPDATE notifications
    SET status = CASE WHEN attempts + 1 >= ${MAX_TELEGRAM_ATTEMPTS} THEN 'failed' ELSE 'pending' END,
        attempts = attempts + 1,
        error = 'drain died mid-send'
    WHERE channel = 'telegram' AND status = 'sending'
      AND (claimed_at < now() - interval '10 minutes'
        OR (type = ${NEW_CLIENT_CARD} AND claimed_at < now() - ${CARD_RECLAIM_MINUTES}::int * interval '1 minute'))`);
}

/**
 * Take up to `limit` pending rows, so that no other drain can take them.
 *
 * ONE statement, atomic: the audit found that two drains ever running at
 * once — a twice-registered worker, the tg-listen container booting the
 * fleet — both read the same thirty 'pending' rows and both POSTed them,
 * because nothing flipped a row until after the Telegram round trip. Both
 * sources are fixed this round; the claim is what makes the next such
 * regression a non-event instead of every staff message arriving twice.
 * `FOR UPDATE SKIP LOCKED` splits concurrent claimers instead of blocking
 * them — round 83's event-drain rule, applied to the other queue.
 */
export async function claimPendingTelegram(limit: number): Promise<string[]> {
  // Not the rows of a seller whose new-client card is part-way 'sending'
  // (third review DRN-3): they would only be held and handed back, and while
  // they are the oldest pending rows they would fill every run's slots for
  // the card's whole reclaim window — nobody else's message, alarms
  // included, would go. The run spends its slots on other people instead.
  // `n` is the candidate row; the card is `c`, through the 'sending' partial
  // index.
  const rows = (await db.execute(sql`
    UPDATE notifications SET status = 'sending', claimed_at = now()
    WHERE id IN (
      SELECT n.id FROM notifications n
      WHERE n.channel = 'telegram' AND n.status = 'pending' AND n.attempts < ${MAX_TELEGRAM_ATTEMPTS}
        AND NOT EXISTS (
          SELECT 1 FROM notifications c
          WHERE c.channel = 'telegram' AND c.status = 'sending' AND c.type = ${NEW_CLIENT_CARD}
            AND c.user_id = n.user_id
            AND (c.payload->'card'->>'done')::int > 0)
      ORDER BY n.created_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED)
    RETURNING id`)) as unknown as { id: string }[];
  return rows.map((r) => r.id);
}

/**
 * Not before this moment (epoch ms) — the drain's own pause.
 *
 * A 429 is Telegram saying «not now», and a refused TOKEN (401/404) is the
 * bot itself being down; neither is a fact about the message in hand, and
 * before round C both were counted as a failed attempt on it, so a burst
 * could spend all six in minutes and write off messages that were never
 * wrong. Module-level because the drain is kicked from everywhere (every
 * `notifyStaffTelegram` enqueues one, and a minute cron runs beside them):
 * without a shared «wait until» each kick walked straight back into the
 * wall it had just been told about.
 */
let notBefore = 0;

/** Tests only: forget a pause a previous case set. */
export function __resetTelegramPause(): void {
  notBefore = 0;
}

/**
 * A staff notification as Telegram will show it — the recipient's words,
 * HTML from the escaped stored text, and our own card link lifted into a
 * «↗️ Ochish» button (staff-html.ts). Exported because an EDIT of a sent
 * message (the approval copies below) must rebuild exactly what was sent.
 *
 * A pre-rendered text's button is in the language the text was WRITTEN in
 * (`textLocaleOf` — Uzbek unless the writer said otherwise: a cargo ping's
 * frame follows its recipient, 0129); an event-rendered one is in the
 * reader's own language.
 */
export function composeStaffMessage(
  type: string,
  payload: Record<string, unknown>,
  locale?: string | null,
): StaffMessage {
  const preRendered = typeof payload.text === 'string' && payload.text.trim() !== '';
  const L = notificationLabels(preRendered ? textLocaleOf(payload) : locale);
  return composeStaffHtml(type, renderTelegramText(type, payload, locale), {
    appUrl: process.env.APP_URL,
    // «Prixod keldi» with no deal on the prixod: the link opens the card AT
    // its deal picker, and the button says what it is for. A calc ping names
    // the door its writer drew (`payload.openAs`, calc-ping.ts) — by TYPE
    // first, so no other message linking a lead or a deal is renamed.
    openLabel:
      !preRendered && arrivalOpensDealPicker(type, payload)
        ? L.attachDealButton
        : type === 'AgentCase'
          ? L.openChat
          : (calcPingOpenLabel(type, payload, L) ?? L.openInApp),
  });
}

/**
 * A pre-rendered staff message sent NOW, to a person who asked for it — the
 * drain's own dressing AND its own delivery (`deliverStaffMessage`), so the
 * copy a person pulls from the bot («📊 Holat») and the copy the drain pushes
 * cannot follow two rules: on both roads a refused «↗️ Ochish» button puts the
 * link back into the text instead of dropping it with the keyboard (REL).
 * No row, no mute, no retry — the person is looking at the chat.
 */
export async function sendStaffMessage(
  chatId: bigint,
  type: string,
  payload: Record<string, unknown>,
): Promise<SendResult> {
  return deliverStaffMessage(chatId, composeStaffMessage(type, payload), null);
}

/** A Bot API answer as the sender's verdict — for the one call made by hand. */
function answerAsResult(answer: Awaited<ReturnType<typeof botCall>>): SendResult {
  const result = answer.result as { message_id?: number } | null;
  return {
    ok: answer.ok,
    status: answer.status,
    description: answer.description,
    messageId: answer.ok && typeof result?.message_id === 'number' ? result.message_id : null,
    retryAfter: answer.retryAfter,
    permanent: !answer.ok && isPermanentFailure(answer.status),
    botDown: !answer.ok && isBotFailure(answer.status),
    usedFallback: false,
  };
}

/** Telegram refused a BUTTON (not our markup, not the chat). */
const BUTTON_REFUSAL = /button|keyboard|reply.?markup/i;

/**
 * What a keyboard keeps when Telegram refuses a BUTTON: the CALLBACK rows only
 * (a press like «📎 Fayl qo‘shish» or «✅ Bajarildi» is not what was refused —
 * every URL is a suspect), and the text says every link the keyboard dropped,
 * so the message loses no door (0153: «Prixod keldi» grew a second URL button,
 * «🧮 Hisoblatish», and the day list carries one per calc job). The lifted card
 * link goes back as it always did — bare, the line it was lifted from; any
 * other URL button with its own words before it.
 */
export function keyboardAfterButtonRefusal(
  html: string,
  rows: readonly (readonly BotButton[])[],
  liftedUrl: string | null,
): { html: string; rows: BotButton[][] } {
  const kept = rows
    .map((row) => row.filter((button) => !('url' in button)))
    .filter((row) => row.length > 0);
  const lines: string[] = [];
  for (const button of rows.flat()) {
    if (!('url' in button)) continue;
    lines.push(button.url === liftedUrl ? h(button.url) : `${h(button.text)}: ${h(button.url)}`);
  }
  return { html: lines.length > 0 ? `${html}\n${lines.join('\n')}` : html, rows: kept };
}

/**
 * Send one staff message.
 *
 * The ordinary path is the one sender and its fallbacks. The exception is a
 * message that carries a URL BUTTON — its card link lifted into one, or a
 * button row that is a link (🧮): the sender's own answer to a refused
 * keyboard is to send the text WITHOUT it — which here would deliver a message
 * that lost its link altogether, and with it every callback beside the link.
 * So that one attempt is made by hand, and a refused button keeps the callback
 * rows and puts every link back into the text (REL: the sentence must never
 * depend on the button, map-link.ts's rule; `keyboardAfterButtonRefusal`).
 */
async function deliverStaffMessage(
  chatId: bigint,
  message: StaffMessage,
  buttons: BotButton[][] | null,
  // Carried into ALL THREE sends, the hand-made one included: a night-silent
  // push whose card link became a button used to ring, because that attempt
  // never went through `sendText` (0113, the design judge's finding 1).
  silent = false,
): Promise<SendResult> {
  const rows = [...(buttons ?? []), ...(message.urlRow ? [message.urlRow] : [])];
  if (!rows.some((row) => row.some((button) => 'url' in button))) {
    return sendText({ chatId, html: message.html, replyMarkup: keyboardOf(rows), silent });
  }
  const first = await botCall('sendMessage', {
    chat_id: Number(chatId),
    text: message.html,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...(silent ? { disable_notification: true } : {}),
    reply_markup: { inline_keyboard: rows },
  });
  if (first.ok || first.status !== 400) return answerAsResult(first);
  if (BUTTON_REFUSAL.test(first.description)) {
    logger.warn({ description: first.description }, 'telegram refused a link button — the links go back in the text');
    const after = keyboardAfterButtonRefusal(message.html, rows, message.url);
    return sendText({ chatId, html: after.html, replyMarkup: keyboardOf(after.rows), silent });
  }
  // Anything else Telegram refused (our HTML, most likely): the sender's own
  // fallbacks know what to do with it.
  return sendText({ chatId, html: message.html, replyMarkup: keyboardOf(rows), silent });
}

/** Telegram's ceiling on a caption, counted as it counts (`visibleLength`). */
const CAPTION_MAX = 1024;

/**
 * The seller's offer WITH its sheet (his 2026-10-27: «narx taklifi text bolib
 * sotuvchi telegramiga kelyabti pdf ham birga kelsin telegramga shu
 * telegramni ozini jonatish imkoni uchun»): the PDF, with the offer text as
 * its caption — ONE message, so a forward carries both to the customer.
 *
 * Null means «not this kind, or no sheet to print» and the text goes as it
 * always did: the sheet is an addition, never the delivery (round C's photo
 * rule). The sheet is built HERE, at send time, through a dynamic import
 * (platform never imports wms statically — the boss.ts crossing), because a
 * PDF in the queue's jsonb is bytes in a table read every minute.
 *
 * A refusal that is about the FILE (a 400 — too big, a shape Telegram will
 * not take) sends the text alone; any other failure is returned as it is, so
 * the drain pauses on a 429 and retries the row on a 5xx with the sheet again.
 * A caption over Telegram's 1024 (a very long client name) goes as the text
 * and then the sheet in reply to it — two messages, but nothing cut.
 */
async function deliverWithSheet(
  type: string,
  chatId: bigint,
  message: StaffMessage,
  payload: Record<string, unknown>,
  silent: boolean,
): Promise<SendResult | null> {
  if (type !== 'CalcOffer' || typeof payload.offerId !== 'string') return null;
  let file: { bytes: Uint8Array; fileName: string } | null = null;
  try {
    const { offerSheetFile } = await import('../../wms/calc/offer-sheet-file');
    file = await offerSheetFile(payload.offerId);
  } catch (err) {
    logger.warn({ err, offerId: payload.offerId }, 'offer sheet not built — the text goes alone');
    return null;
  }
  if (!file) return null;
  const document = { bytes: file.bytes, filename: file.fileName, contentType: 'application/pdf' };
  const keyboard = keyboardOf(message.urlRow ? [message.urlRow] : null);

  if (visibleLength(message.html) <= CAPTION_MAX) {
    const res = await sendDocument({ chatId, document, captionHtml: message.html, replyMarkup: keyboard, silent });
    if (res.ok || res.status !== 400) return res;
    logger.warn({ description: res.description, offerId: payload.offerId }, 'telegram refused the offer sheet — the text goes alone');
    return null;
  }
  const text = await deliverStaffMessage(chatId, message, null, silent);
  if (!text.ok) return text;
  const sheet = await sendDocument({
    chatId,
    document,
    silent,
    ...(text.messageId !== null ? { replyToMessageId: text.messageId } : {}),
  });
  if (!sheet.ok) logger.warn({ description: sheet.description, offerId: payload.offerId }, 'offer sheet after a long text not sent');
  return text;
}

/**
 * The new-client card (0152): the staff instruction FIRST — the drain's own
 * dressing and sender, the client card's link lifted into «↗️ Ochish» — then
 * the forwardable part, step by step, through the zametka sender itself
 * (`sendPlan`: streaming, the file-id cache, the photo downgrade, the stale-id
 * fallback; never send.ts's photo/album/document senders, which take whole
 * Buffers and cannot cache an album).
 *
 * The forwardable part is sent EXACTLY as planned: no bold title, no staff
 * link, no keyboard, no «(qisqartirildi)», never protect_content — it is the
 * customer's message, forwarded by the seller as it stands, so nothing of the
 * staff dressing may touch it (`message` is the staff line alone).
 *
 * Progress is the row's (note-card.ts): stamped in SQL after each confirmed
 * step, read back on a replay. A 429 or a refused token answers with the
 * drain's own pause; Telegram's «no» to an attempt is the drain's attempt
 * counting; an answer that never came is `maybe` — stepped over and never
 * sent twice.
 *
 * Our own file that cannot be read is retried (review P1-DLV-2) — but on the
 * row's LAST attempt (review FR1-4) it is stepped over instead, as `skipped`,
 * and the rest of the card still goes: a storage outage of half a minute
 * spends a run-counted budget, and failing the whole remainder at that step
 * would drop the addresses with the one photo that could not be read. The
 * skipped file is named in the row's `error` (the drain writes the returned
 * description there) and in the log.
 */
async function deliverNoteCard(
  type: string,
  notificationId: string,
  chatId: bigint,
  message: StaffMessage,
  payload: Record<string, unknown>,
  silent: boolean,
  lastAttempt: boolean,
): Promise<SendResult | null> {
  if (type !== NEW_CLIENT_CARD) return null;
  const card = noteCardOf(payload);
  if (!card) return null;
  const cursor: NoteCardCursor = {
    done: card.done,
    head: card.head,
    ids: [...card.ids],
    maybe: [...card.maybe],
    skipped: [...card.skipped],
    skippedWhy: [...card.skippedWhy],
  };
  const stamp = async () => {
    // Merged in SQL, the cursor's fields only: the frozen plan beside them is
    // never rewritten. `claimed_at` moves with it — the card's HEARTBEAT, so
    // the card's short reclaim window (note-card.ts `CARD_RECLAIM_MINUTES`)
    // is counted from the last step that landed, never from the run's claim.
    await db.execute(sql`
      UPDATE notifications
         SET payload = jsonb_set(payload, '{card}', (payload->'card') || ${JSON.stringify(cursor)}::jsonb),
             claimed_at = now()
       WHERE id = ${notificationId}`);
  };
  const total = card.steps.length + 1;

  while (cursor.done < total) {
    if (cursor.done === 0) {
      const res = await deliverStaffMessage(chatId, message, null, silent);
      if (!res.ok) {
        if (cardStepVerdict(res) !== 'ambiguous') return res;
        cursor.maybe.push(0);
        logger.warn({ notificationId, status: res.status, description: res.description }, 'new-client card: staff line may be in the chat — not sent again');
      } else if (res.messageId !== null) {
        cursor.head = res.messageId;
        cursor.ids.push(res.messageId);
      }
      cursor.done = 1;
      await stamp();
      continue;
    }
    const { drainPlanApi, sendPlan } = await import('../telegram/note-send');
    const api = drainPlanApi();
    if (!api) return { ...NOT_SENT, description: 'no_bot_token' };
    const outcome = await sendPlan(api, chatId, card.steps, {
      fromStep: cursor.done - 1,
      onRateLimit: 'return',
      silent,
      onStep: async (index, ids) => {
        cursor.done = index + 2;
        cursor.ids.push(...ids);
        await stamp();
      },
    });
    if (!outcome.stop) break;
    const stop = outcome.stop;
    const failed: SendResult = {
      ...NOT_SENT,
      status: stop.status,
      description: stop.description,
      retryAfter: stop.retryAfter,
      permanent: isPermanentFailure(stop.status),
      botDown: isBotFailure(stop.status),
    };
    const verdict = cardStepVerdict(failed);
    if (verdict === 'retry' && lastAttempt && stop.description.startsWith(SOURCE_UNREADABLE)) {
      // The last attempt, and the bytes are still not ours to send: not in the
      // chat (the body never completed), never retried again — stepped over.
      cursor.skipped.push(stop.index + 1);
      cursor.skippedWhy.push(`step ${stop.index + 1}: ${stop.description}`);
      cursor.done = stop.index + 2;
      logger.warn(
        { notificationId, step: stop.index + 1, description: stop.description },
        'new-client card: our own file could not be read on the last attempt — stepped over, the rest still go',
      );
      await stamp();
      continue;
    }
    if (verdict !== 'ambiguous') return failed;
    cursor.maybe.push(stop.index + 1);
    cursor.done = stop.index + 2;
    logger.warn(
      { notificationId, step: stop.index + 1, status: stop.status, description: stop.description },
      'new-client card: a step may be in the chat — not sent again',
    );
    await stamp();
  }
  // A file stepped over is said to the SELLER (third review WORDS-5): the
  // staff line promised «pastdagi N ta xabar», and in the commonest card —
  // one photo under the whole caption — the skipped step IS the forwardable
  // part. One closing line with the card's own link (the resend lives
  // there); its failure is logged and never fails a card already sent. From
  // the SAVED cursor (fourth check FC1-1): a pause after the skip comes back
  // here on a later run, and this is reached once — when the card completes.
  // Counted in FILES (FC1-3): one unreadable member costs its whole album.
  const why = cursor.skippedWhy.length > 0 ? cursor.skippedWhy : cursor.skipped.map((step) => `step ${step}`);
  if (cursor.skipped.length > 0) {
    const files = cursor.skipped.reduce((sum, step) => {
      const planned = card.steps[step - 1];
      return sum + (planned && planned.kind === 'media' ? planned.files.length : 1);
    }, 0);
    const closing: StaffMessage = {
      html: h(
        `⚠ ${files} ta fayl o‘qilmadi va yuborilmadi — yuqoridagi xabar to‘liq emas. ` +
          'Mijoz kartasidagi «📨 Manzil xabarini menga yuborish» bilan qayta oling.',
      ),
      url: message.url,
      urlRow: message.urlRow,
    };
    const said = await deliverStaffMessage(chatId, closing, null, silent).catch((err: unknown) => {
      logger.warn({ err, notificationId }, 'new-client card: the closing line about a skipped file was not sent');
      return null;
    });
    if (said && !said.ok) logger.warn({ notificationId, status: said.status }, 'new-client card: the closing line about a skipped file was not sent');
  }
  // The row remembers the staff line (step 0) as its message — the one with
  // the card's link on it — and, when a file was stepped over, which one.
  return {
    ...NOT_SENT,
    ok: true,
    status: 200,
    messageId: cursor.head,
    description: why.length > 0 ? `skipped ${why.join('; ')}` : '',
  };
}

const NOT_SENT: SendResult = {
  ok: false,
  status: 0,
  description: '',
  messageId: null,
  retryAfter: null,
  permanent: false,
  botDown: false,
  usedFallback: false,
};

/**
 * Show a colleague the customer's OWN message before our sentence about it
 * (round C, contract 2): a photo of a damaged carton or a voice note is not
 * something a line of text can carry. Best-effort — the sentence goes either
 * way — and remembered on the row, so a retry of the sentence after a 429
 * does not forward the same photo twice.
 */
async function forwardOriginal(
  notificationId: string,
  staffChatId: bigint,
  payload: Record<string, unknown>,
): Promise<SendResult | null> {
  const from = payload.forwardFrom as { chatId?: unknown; messageId?: unknown } | undefined;
  if (!from || payload.forwarded === true) return null;
  const fromChat = Number(from.chatId);
  const messageId = Number(from.messageId);
  if (!Number.isFinite(fromChat) || !Number.isInteger(messageId)) return null;
  const answer = await botCall('forwardMessage', {
    chat_id: Number(staffChatId),
    from_chat_id: fromChat,
    message_id: messageId,
  });
  if (!answer.ok && !isPermanentFailure(answer.status)) {
    /*
     * A MOMENT, not the message (round C review, CONV-4): a 5xx, a deadline, a
     * 429 or a refused token. The customer's file exists nowhere but in their
     * private chat with the bot, which no person can open — so the row is
     * NOT sent without it. Handed back as this row's failure: the drain's own
     * rules (pause, release, or an attempt counted) bring it round again, and
     * the next run forwards first.
     */
    logger.warn({ notificationId, status: answer.status, description: answer.description }, 'customer message not forwarded yet — retrying');
    return {
      ok: false,
      status: answer.status,
      description: answer.description,
      messageId: null,
      retryAfter: answer.retryAfter,
      permanent: false,
      botDown: isBotFailure(answer.status),
      usedFallback: false,
    };
  }
  if (!answer.ok) {
    // Refused for good (the customer deleted it, the chat is gone): the text
    // still goes on its own.
    logger.warn({ notificationId, description: answer.description }, 'customer message cannot be forwarded — the text still goes');
    return null;
  }
  await db.execute(sql`
    UPDATE notifications SET payload = payload || '{"forwarded": true}'::jsonb
    WHERE id = ${notificationId}`);
  return null;
}

/**
 * The author's own messages a task was given with (docs/TELEGRAM-TOPSHIRIQ.md
 * §4), forwarded BEFORE the task's text — ONE `forwardMessages` call per chat
 * they sit in (in practice one: the draft lives in the author's chat), so an
 * album stays an album and a source Telegram will not forward is skipped by
 * Telegram itself.
 *
 * `forwarded` is written only AFTER the call returns, never before and never
 * per message (the review): `forwardOriginal` extended to a list would have
 * re-sent everything on a retry after a partial failure. A moment's failure
 * hands the row back like `forwardOriginal` does — the author's voice note
 * exists nowhere a colleague can open — and a refusal for good lets the text
 * go on alone.
 */
async function forwardSources(
  notificationId: string,
  staffChatId: bigint,
  payload: Record<string, unknown>,
): Promise<SendResult | null> {
  if (payload.forwarded === true || !Array.isArray(payload.forwards)) return null;
  const byChat = new Map<number, number[]>();
  for (const source of payload.forwards as { chatId?: unknown; messageId?: unknown }[]) {
    const chat = Number(source?.chatId);
    const message = Number(source?.messageId);
    if (!Number.isFinite(chat) || !Number.isInteger(message)) continue;
    byChat.set(chat, [...(byChat.get(chat) ?? []), message]);
  }
  if (byChat.size === 0) return null;
  for (const [fromChat, ids] of byChat) {
    const answer = await botCall('forwardMessages', {
      chat_id: Number(staffChatId),
      from_chat_id: fromChat,
      // Telegram wants them strictly increasing, which is also their order.
      message_ids: [...new Set(ids)].sort((a, b) => a - b),
    });
    if (!answer.ok && !isPermanentFailure(answer.status)) {
      logger.warn({ notificationId, status: answer.status, description: answer.description }, 'task sources not forwarded yet — retrying');
      return {
        ok: false,
        status: answer.status,
        description: answer.description,
        messageId: null,
        retryAfter: answer.retryAfter,
        permanent: false,
        botDown: isBotFailure(answer.status),
        usedFallback: false,
      };
    }
    if (!answer.ok) {
      logger.warn({ notificationId, description: answer.description }, 'task sources cannot be forwarded — the text still goes');
    }
  }
  await db.execute(sql`
    UPDATE notifications SET payload = payload || '{"forwarded": true}'::jsonb
    WHERE id = ${notificationId}`);
  return null;
}

/**
 * A task's copies the ASSIGNEE holds — the ones a handover makes stale too.
 * `TaskSources` carries no buttons, but it forwards the author's messages,
 * which must never reach a person who no longer has the task.
 */
const ASSIGNEE_TASK_COPIES = new Set(['TaskAssigned', 'TaskReminder', 'TaskAnswer', 'TaskSources']);
/** …and the author's: their question copy, «boshqaga o‘tdi». */
const AUTHOR_TASK_COPIES = new Set(['TaskQuestion', 'TaskReassigned']);

/**
 * Is this task copy still worth sending, and with what buttons?
 *
 * Mutes a single-task copy whose task is no longer open, or — for the
 * assignee's copies — no longer this person's. Re-reads `accepted` so a 👀
 * pressed on an earlier copy is not drawn again. Filters a `TasksDue`'s
 * buttons to the tasks still open and still the reader's (its TEXT is the
 * morning's and stays).
 * A task id that names no row sends as it always did (the approval rule):
 * a malformed payload is the renderer's problem, not this check's.
 */
async function taskCopyLive(
  type: string,
  payload: Record<string, unknown>,
  userId: string,
): Promise<{ mute?: string; payload?: Record<string, unknown> }> {
  if (type === 'TasksDue' && Array.isArray(payload.tasks)) {
    const ids = (payload.tasks as { id?: unknown }[])
      .map((entry) => entry?.id)
      .filter((id): id is string => typeof id === 'string' && UUID_RE.test(id));
    if (ids.length === 0) return {};
    // Open AND still this reader's: a task handed on keeps its status, and
    // the old holder's ✅ would close the new holder's task (review tasks-4).
    const open = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(inArray(tasks.id, ids), eq(tasks.status, 'open'), eq(tasks.assigneeId, userId)));
    const still = new Set(open.map((row) => row.id));
    return {
      payload: {
        ...payload,
        tasks: (payload.tasks as { id?: unknown }[]).filter((entry) => typeof entry?.id === 'string' && still.has(entry.id)),
      },
    };
  }
  if (!ASSIGNEE_TASK_COPIES.has(type) && !AUTHOR_TASK_COPIES.has(type)) return {};
  const taskId = payload.taskId;
  if (typeof taskId !== 'string' || !UUID_RE.test(taskId)) return {};
  const [task] = await db
    .select({ status: tasks.status, assigneeId: tasks.assigneeId, acceptedAt: tasks.acceptedAt })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  if (!task) return {};
  if (task.status !== 'open') return { mute: 'closed before it was sent' };
  if (ASSIGNEE_TASK_COPIES.has(type) && task.assigneeId !== userId) {
    return { mute: 'handed on before it was sent' };
  }
  return { payload: { ...payload, accepted: task.acceptedAt !== null } };
}

/**
 * An AI sotuvchi card corrected after its send (identity review): the purge
 * that blanked a chat's cards, a decision that closed a stranger or echo
 * card, a draft card re-rendered — each edits the copies that carry `tg`,
 * and a copy this drain had CLAIMED ('sending') carried none yet, so it went
 * out with the words and buttons it was claimed with: a purged customer's
 * lines, a live «🆕 Yangi lid» on a decided chat, «💵 Narx yozaman» on an
 * answer whose link is gone. Asked once the copy's `tg` is written — the
 * order is the argument, as `retireIfClosedInFlight`'s: a writer that commits
 * after the merge finds the copy by `tg` and edits it itself — by the payload
 * its own UPDATE returned, which a merge landed before it is in (a payload it
 * READ before the merge would not be, and neither side would edit) — one that
 * committed before this read is seen by it. The row as it stands is rendered
 * by the drain's own composer (the payload is the whole card — platform asks
 * no wms) and the copy just sent is edited only when that differs from what
 * went out. Best-effort: the copy is sent, and an edit is a courtesy.
 */
async function correctAgentCopyInFlight(
  notificationId: string,
  type: string,
  sent: { html: string; rows: BotButton[][] },
  tg: { chatId: number; messageId: number },
  locale: string | null,
): Promise<void> {
  const [row] = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(eq(notifications.id, notificationId));
  if (!row) return;
  const now = row.payload as Record<string, unknown>;
  const message = composeStaffMessage(type, now, locale);
  const rows = [...(buttonsFor(type, now) ?? []), ...(message.urlRow ? [message.urlRow] : [])];
  if (message.html === sent.html && JSON.stringify(rows) === JSON.stringify(sent.rows)) return;
  const res = await editText({ chatId: tg.chatId, messageId: tg.messageId, html: message.html, replyMarkup: keyboardOf(rows) });
  if (!res.ok) {
    logger.warn({ notificationId, description: res.description }, 'agent card copy not corrected after its send');
    return;
  }
  // The copy now shows the card as the row stands — a draft the row was re-pointed at while it was in flight.
  const shown = shownStamp(type, now);
  if (shown) {
    await db
      .update(notifications)
      .set({ payload: sql`${notifications.payload} || ${JSON.stringify({ shown })}::jsonb` })
      .where(and(eq(notifications.id, notificationId), sql`${notifications.payload}->>'draftId' = ${shown.draftId}`));
  }
}

/**
 * Which AI draft a copy of an `AgentDraft` card shows on his screen, and since
 * when (`shown`, written beside `tg`): the payload's own `draftId` as it went
 * out, or as an edit put it there. «O'zi yuborish» presses a reply only a hold
 * after its OWN card reached him (wms agent auto-send `cardShownAt`) — a card
 * re-pointed at a newer draft whose edit failed still shows the previous one.
 * A plain payload key; nothing here knows what a draft is. Null for any other
 * message.
 *
 * Written beside it, once, by the send: `rang` — whether the copy arrived with a
 * sound (`sendsSilently`, decided by the run's own clock). An edit rings nothing
 * and never rewrites it, so it stays the fact about the copy whichever draft the
 * row is re-pointed at: «o'zi yuborish» counts down only on a card that rang
 * (auto-send `copyRang`).
 */
function shownStamp(type: string, payload: Record<string, unknown>): { draftId: string; at: string } | null {
  if (type !== 'AgentDraft' || typeof payload.draftId !== 'string' || payload.draftId === '') return null;
  return { draftId: payload.draftId, at: new Date().toISOString() };
}

/**
 * The second half of the send-time check, asked AFTER the row reads 'sent'
 * with its message id (review tasks-1). A door that closed or moved the task
 * while this copy was in flight — the author's «🗑 Bekor qilish» seconds after
 * a draft, landing during the forwards — ran its retire against a row in
 * «sending», which the retire cannot see; this copy would keep live buttons
 * for ever. So the drain retires that one row itself. The order is the whole
 * argument: 'sent' is written first, so a close that commits after this read
 * finds the row through its own retire.
 */
async function retireIfClosedInFlight(
  notificationId: string,
  type: string,
  payload: Record<string, unknown>,
  userId: string,
): Promise<void> {
  if (type === TASK_LIST_TYPE) {
    // The rows that went out (the payload already filtered at send time).
    const ids = (Array.isArray(payload.tasks) ? (payload.tasks as { id?: unknown }[]) : [])
      .map((entry) => entry?.id)
      .filter((id): id is string => typeof id === 'string' && UUID_RE.test(id));
    if (ids.length === 0) return;
    const live = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(inArray(tasks.id, ids), eq(tasks.status, 'open'), eq(tasks.assigneeId, userId)));
    const still = new Set(live.map((row) => row.id));
    const gone = ids.filter((id) => !still.has(id));
    // A list is redrawn from what stands, so its outcome word is never read.
    if (gone.length > 0) retireTaskCopiesSoon({ taskIds: gone, outcome: 'done', onlyNotificationIds: [notificationId] });
    return;
  }
  if (!(TASK_COPY_TYPES as readonly string[]).includes(type)) return;
  const taskId = payload.taskId;
  if (typeof taskId !== 'string' || !UUID_RE.test(taskId)) return;
  const [task] = await db
    .select({ status: tasks.status, assigneeId: tasks.assigneeId })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  if (!task) return;
  const outcome: TaskCopyOutcome | null =
    task.status === 'done'
      ? 'done'
      : task.status !== 'open'
        ? 'cancelled'
        : ASSIGNEE_TASK_COPIES.has(type) && task.assigneeId !== userId
          ? 'reassigned'
          : null;
  if (outcome) retireTaskCopiesSoon({ taskIds: [taskId], outcome, onlyNotificationIds: [notificationId] });
}

/**
 * Hand the rest of a run back to the queue exactly as it was: pending, no
 * claim, no attempt counted. ONE statement, so a pause can never leave half a
 * run parked in 'sending' for the ten-minute reclaim to charge an attempt for.
 */
async function releaseClaims(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(notifications)
    .set({ status: 'pending', claimedAt: null })
    .where(and(inArray(notifications.id, ids), eq(notifications.status, 'sending')));
}

/**
 * The run's rows with every new-client card already PART-WAY in a chat moved
 * to the front, the rest in their own order (a stable sort, created_at as
 * read). Such a card's remainder must reach the seller before anything else of
 * his — an older row still retrying would otherwise land between the card's
 * delivered part and the rest of it (review P1-DLV-4). Rows of different people
 * never share a chat, so moving one person's card ahead of another person's
 * row changes nothing anybody reads.
 */
function cardsInProgressFirst<T extends { type: string; payload: unknown }>(rows: T[]): T[] {
  const started = (row: T) =>
    row.type === NEW_CLIENT_CARD && (noteCardOf(row.payload as Record<string, unknown>)?.done ?? 0) > 0;
  return [...rows.filter(started), ...rows.filter((row) => !started(row))];
}

/**
 * Is this card's first step already in the chat — read back from the row the
 * card stamps after every step? A read that fails answers yes: holding a
 * person's rows back one run is the safe side of not knowing.
 */
async function cardStartedNow(notificationId: string): Promise<boolean> {
  try {
    const rows = (await db.execute(sql`
      SELECT (payload->'card'->>'done')::int AS done FROM notifications WHERE id = ${notificationId}`)) as unknown as {
      done: number | null;
    }[];
    return (rows[0]?.done ?? 0) > 0;
  } catch {
    return true;
  }
}

/**
 * The sellers whose new-client card ANOTHER run left part-way (review
 * FR1-1): 'sending', not claimed by this run, at least one step already in
 * the chat. A drain killed mid-card by a deploy leaves exactly that — and
 * until the card's short reclaim puts it back, every run would otherwise send
 * that seller's later rows into the middle of the card he forwards to the
 * customer. A card a LIVE drain elsewhere is sending is held for the same
 * reason. `claimedIds` is never empty here (the drain returns first).
 */
async function cardsPartWayElsewhere(claimedIds: string[]): Promise<string[]> {
  const rows = await db
    .selectDistinct({ userId: notifications.userId })
    .from(notifications)
    .where(
      and(
        eq(notifications.channel, 'telegram'),
        eq(notifications.type, NEW_CLIENT_CARD),
        eq(notifications.status, 'sending'),
        notInArray(notifications.id, claimedIds),
        sql`(${notifications.payload}->'card'->>'done')::int > 0`,
      ),
    );
  return rows.map((row) => row.userId);
}

/**
 * Is this card still THIS run's to send — and its heartbeat moved now?
 *
 * The run's rows share one claim moment, and the rows ahead of a card may
 * take longer than the card's short reclaim window (FR1-1): the reclaim may
 * then have put the card back and another drain taken it. The reclaim counts
 * an attempt, so a card whose attempts no longer match the run's read is
 * somebody else's now and is left alone. Asked as the UPDATE that refreshes
 * `claimed_at`, so from here the window counts from the card's own start. A
 * read that fails answers no: a card not sent this run is reclaimed and sent
 * later; a card sent by two drains is the customer's album twice.
 */
async function keepCardClaim(notificationId: string, attempts: number): Promise<boolean> {
  try {
    const rows = (await db.execute(sql`
      UPDATE notifications SET claimed_at = now()
       WHERE id = ${notificationId} AND status = 'sending' AND attempts = ${attempts}
      RETURNING id`)) as unknown as { id: string }[];
    return rows.length > 0;
  } catch (err) {
    logger.warn({ err, notificationId }, 'new-client card claim not confirmed — left for the reclaim');
    return false;
  }
}

export async function sendPendingTelegram(now: Date = new Date()): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return;
  // Asked BEFORE claiming, so the kicks that arrive during a pause cost a
  // clock read and not a claim-and-release of thirty rows each.
  if (Date.now() < notBefore) return;

  await reclaimStaleTelegram();
  const claimedIds = await claimPendingTelegram(30);
  if (claimedIds.length === 0) return;
  const pending = cardsInProgressFirst(
    await db
      .select()
      .from(notifications)
      .where(inArray(notifications.id, claimedIds))
      .orderBy(notifications.createdAt),
  );

  // One dead chat must not hold up the queue. Every row is attempted, its
  // own failure recorded, and the batch reports at the end — before this,
  // the first driver who blocked the bot stopped every message behind them,
  // including "boxes missing in transit".
  let failed = 0;
  const settled = new Set<string>();
  // People whose new-client card stopped part-way in THIS run (review
  // P1-DLV-4): the card's delivered part is already in their chat, and the
  // seller multi-selects it together with the remainder to forward to the
  // customer — so nothing else of theirs goes between the two. Their later
  // rows are handed back untouched (no attempt counted) and go next run,
  // after the card's own retry, which `cardsInProgressFirst` puts first.
  // Seeded with the sellers whose card ANOTHER run left part-way (FR1-1): a
  // dead drain's card is in their chat too, and it is not in this run at all.
  let elsewhere: string[];
  try {
    elsewhere = await cardsPartWayElsewhere(claimedIds);
  } catch (err) {
    // Not knowing whose card is part-way must not send into one: the run is
    // handed back whole, no attempt counted, and pg-boss retries.
    await releaseClaims(claimedIds);
    throw err;
  }
  const heldFor = new Set<string>(elsewhere);

  for (const notification of pending) {
    if (heldFor.has(notification.userId)) {
      await releaseClaims([notification.id]);
      settled.add(notification.id);
      continue;
    }
    // A card the short reclaim took back while the rows ahead of it were sent
    // is another drain's now — never sent from this run's stale copy. And its
    // seller is HELD for the rest of the run (third review DRN-1): whichever
    // reason the claim said no — another drain is sending it, or the
    // heartbeat's own write failed and it stays 'sending' on this run's
    // claim — the card may be part-way in his chat, and nothing else of his
    // may land inside it. A held row only goes back pending, no attempt
    // counted, so holding a card that had not started costs one run.
    if (notification.type === NEW_CLIENT_CARD && !(await keepCardClaim(notification.id, notification.attempts))) {
      heldFor.add(notification.userId);
      settled.add(notification.id);
      continue;
    }
    const recipient = await db.query.users.findFirst({
      columns: { locale: true, active: true },
      where: eq(users.id, notification.userId),
    });
    // Asked at DELIVERY as well as at recipient-building: rows queued before
    // the person was deactivated must stop too, and a person deactivated
    // between the two moments must not get one last debt figure.
    if (!recipient?.active) {
      await db
        .update(notifications)
        .set({ status: 'muted', error: 'user deactivated' })
        .where(eq(notifications.id, notification.id));
      settled.add(notification.id);
      continue;
    }
    const link = await db.query.telegramLinks.findFirst({
      where: and(
        eq(telegramLinks.userId, notification.userId),
        eq(telegramLinks.status, 'linked'),
      ),
    });
    if (!link?.telegramChatId) {
      await db
        .update(notifications)
        .set({ status: 'muted', error: 'telegram not linked' })
        .where(eq(notifications.id, notification.id));
      settled.add(notification.id);
      continue;
    }
    const payload = notification.payload as Record<string, unknown>;
    // A debtor question already DECIDED is never asked with live buttons.
    // Asked at SEND time because a decision cannot see every copy: one written
    // after it (the event fan-out lagging a restart), or one the drain held in
    // «sending» at that moment and later put back (round C review's verifier;
    // `retireApprovalCopies` mutes the plainly-pending ones as a cheap belt).
    if (notification.type === 'DebtApprovalRequested' && (await approvalDecided(payload.approvalId))) {
      await db
        .update(notifications)
        .set({ status: 'muted', error: 'decided before it was sent' })
        .where(eq(notifications.id, notification.id));
      settled.add(notification.id);
      continue;
    }
    // The same rule for a task's copies (review telegram-mechanics-5): a copy
    // queued before the task closed — or before it was handed to somebody
    // else — never goes out with live buttons, and never forwards the
    // author's messages to a person who no longer has the task.
    // A read that fails sends the copy as it always went — every press is
    // re-checked on the server, and one blip must not throw the whole run.
    const live = await taskCopyLive(notification.type, payload, notification.userId).catch((err: unknown) => {
      logger.warn({ err, notificationId: notification.id }, 'task copy check failed — sent as queued');
      return {} as Awaited<ReturnType<typeof taskCopyLive>>;
    });
    if (live.mute) {
      await db
        .update(notifications)
        .set({ status: 'muted', error: live.mute })
        .where(eq(notifications.id, notification.id));
      settled.add(notification.id);
      continue;
    }
    const sendPayload = live.payload ?? payload;

    let res: SendResult;
    // What went out — the text and every keyboard row — for the agent card's after-send check.
    let sentAs: { html: string; rows: BotButton[][] } | null = null;
    // Without a sound — decided ONCE, by this run's own clock, and recorded on an AI card's copy (`rang`): the row's
    // `sent_at` is written after the round trip, and a run begun at 07:59:59 sends silently past 08:00.
    const silent = sendsSilently(notification.type, payload, now);
    try {
      // Inline buttons ride on the send, by type (staff bot, round 35): a
      // task lands with its buttons, a debtor request with «Ruxsat / Yo‘q».
      // INSIDE the try (round C review): a payload a renderer chokes on fails
      // its own row, where outside it threw the whole run and parked every
      // claimed row behind it in «sending» until the reclaim charged them.
      const buttons = buttonsFor(notification.type, sendPayload);
      const message = composeStaffMessage(notification.type, payload, recipient.locale);
      sentAs = { html: message.html, rows: [...(buttons ?? []), ...(message.urlRow ? [message.urlRow] : [])] };
      res =
        (await forwardOriginal(notification.id, link.telegramChatId, payload)) ??
        (await forwardSources(notification.id, link.telegramChatId, payload)) ??
        (await deliverNoteCard(
          notification.type,
          notification.id,
          link.telegramChatId,
          message,
          payload,
          silent,
          notification.attempts + 1 >= MAX_TELEGRAM_ATTEMPTS,
        )) ??
        (await deliverWithSheet(
          notification.type,
          link.telegramChatId,
          message,
          payload,
          silent,
        )) ??
        (await deliverStaffMessage(
          link.telegramChatId,
          message,
          buttons,
          silent,
        ));
    } catch (err) {
      // The sender answers rather than throws; this is the database under
      // it, or a payload no renderer can read.
      res = {
        ok: false,
        status: 0,
        description: String(err),
        messageId: null,
        retryAfter: null,
        permanent: false,
        botDown: false,
        usedFallback: false,
      };
    }

    if (res.ok) {
      // Which message it became (round C): an approval settled elsewhere
      // edits every decider's copy by this, so nobody presses a question
      // that is already answered. jsonb, so no migration.
      const tg =
        res.messageId !== null
          ? { chatId: Number(link.telegramChatId), messageId: res.messageId }
          : null;
      const shown = tg ? shownStamp(notification.type, payload) : null;
      await db
        .update(notifications)
        .set({
          status: 'sent',
          sentAt: new Date(),
          // A new-client card that stepped over a file it could not read on
          // its last attempt says which (FR1-4); every other success clears.
          error: notification.type === NEW_CLIENT_CARD && res.description ? res.description : null,
          // Merged in SQL, not spread from the row read above: the forward
          // may have written `forwarded` onto it since.
          ...(tg ? { payload: sql`${notifications.payload} || ${JSON.stringify(shown ? { tg, shown, rang: !silent } : { tg })}::jsonb` } : {}),
        })
        .where(eq(notifications.id, notification.id));
      settled.add(notification.id);
      // The task may have closed while this copy was in flight (review
      // tasks-1) — asked only now, after 'sent' and the message id are written.
      if (tg) {
        await retireIfClosedInFlight(notification.id, notification.type, sendPayload, notification.userId).catch(
          (err: unknown) => logger.warn({ err, notificationId: notification.id }, 'task copy after-send check failed'),
        );
      }
      // An agent card closed or purged while this copy was in flight (identity review) — never a
      // forward, which is the customer's own message and no card to edit.
      if (tg && sentAs && notification.type.startsWith('Agent') && payload.forwardFrom === undefined && payload.forwards === undefined) {
        await correctAgentCopyInFlight(notification.id, notification.type, sentAs, tg, recipient.locale).catch((err: unknown) =>
          logger.warn({ err, notificationId: notification.id }, 'agent card after-send check failed'),
        );
      }
      continue;
    }

    if (res.status === 429 || res.botDown) {
      // Not this message's fault: pause the drain, put the whole rest of the
      // run back untouched (this row included) and stop. The next kick after
      // the pause resumes where this left off.
      const waitMs = res.botDown ? 60_000 : Math.max(1, res.retryAfter ?? 1) * 1000;
      notBefore = Date.now() + waitMs;
      await releaseClaims(pending.map((row) => row.id).filter((id) => !settled.has(id)));
      logger.warn(
        { status: res.status, description: res.description, waitMs },
        res.botDown ? 'telegram refused the bot token — drain paused' : 'telegram rate limit — drain paused',
      );
      break;
    }

    logger.error({ notificationId: notification.id, status: res.status, description: res.description }, 'telegram send failed');
    failed += 1;
    const attempts = notification.attempts + 1;
    await db
      .update(notifications)
      .set({
        attempts,
        error: res.description || `HTTP ${res.status}`,
        // Out of attempts: stop asking. A blocked bot or a deleted chat
        // never becomes deliverable, and a row that retries for ever keeps
        // the whole job failing. Not terminal yet → back to 'pending', so
        // the claim this drain took does not outlive it.
        status: attempts >= MAX_TELEGRAM_ATTEMPTS ? 'failed' : 'pending',
      })
      .where(eq(notifications.id, notification.id));
    settled.add(notification.id);
    // A card that stopped with part of it already in the chat holds its
    // recipient's later rows back for the rest of this run (P1-DLV-4).
    if (notification.type === NEW_CLIENT_CARD && (await cardStartedNow(notification.id))) {
      heldFor.add(notification.userId);
    }
  }

  // Still throw so pg-boss retries — but only after every row had its turn.
  // Rows already marked `sent` are excluded from the next pass, so a retry
  // re-sends nothing.
  if (failed > 0) throw new Error(`${failed} telegram message(s) failed`);
}

/**
 * Close every decider's copy of a settled debtor/unpriced request (round C).
 *
 * The request goes to everyone who may decide it, each copy carrying «✅
 * Ruxsat / ⛔ Yo‘q». Until now the copies were never touched: the second
 * decider pressed a button on a question already answered and read «allaqachon
 * hal qilingan» — or, worse, a copy that looked open sat in three phones for
 * days. ONE place both doors reach (the web action and the bot), called after
 * the decision is written: each copy that remembers where it went
 * (`payload.tg`, the drain writes it) is rewritten to its own text plus the
 * verdict, the buttons gone and its link kept.
 *
 * Best-effort by nature: Telegram refuses edits to a message older than 48
 * hours, and each edit carries the sender's short deadline.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Is this issue approval no longer waiting? A malformed or missing id answers no — the copy goes as it always did. */
async function approvalDecided(approvalId: unknown): Promise<boolean> {
  if (typeof approvalId !== 'string' || !UUID_RE.test(approvalId)) return false;
  const [row] = await db
    .select({ status: issueApprovals.status })
    .from(issueApprovals)
    .where(eq(issueApprovals.id, approvalId));
  return row !== undefined && row.status !== 'pending';
}

export async function retireApprovalCopies(input: {
  approvalId: string;
  /** When the request was made — nothing older can be one of its copies. */
  since: Date;
  /** Everyone who could have been sent one. */
  userIds: string[];
  verdict: 'approved' | 'refused';
  reasons?: string | null;
  decidedByName?: string | null;
}): Promise<number> {
  // Copies nobody has SENT yet — a drain paused on a 429, a 5xx backoff, a
  // bot token being rotated — would otherwise go out AFTER the decision with
  // live «Ruxsat / Yo‘q» buttons, and nothing would ever retire them (round
  // C review, STAFF-APPROVAL-UNSENT-COPY). `muted` is terminal and is not a
  // delivery problem; a row the drain has already claimed is its to finish.
  await db
    .update(notifications)
    .set({ status: 'muted', error: 'decided before it was sent' })
    .where(
      and(
        gte(notifications.createdAt, input.since),
        eq(notifications.channel, 'telegram'),
        eq(notifications.type, 'DebtApprovalRequested'),
        eq(notifications.status, 'pending'),
        sql`${notifications.payload}->>'approvalId' = ${input.approvalId}`,
      ),
    );
  // No bot, no copies to close — the drain made none (its own first line).
  if (!process.env.TELEGRAM_BOT_TOKEN || input.userIds.length === 0) return 0;
  const rows = await db
    .select({
      id: notifications.id,
      type: notifications.type,
      payload: notifications.payload,
      locale: users.locale,
    })
    .from(notifications)
    .innerJoin(users, eq(users.id, notifications.userId))
    .where(
      and(
        inArray(notifications.userId, input.userIds),
        gte(notifications.createdAt, input.since),
        eq(notifications.channel, 'telegram'),
        eq(notifications.type, 'DebtApprovalRequested'),
        sql`${notifications.payload}->>'approvalId' = ${input.approvalId}`,
        sql`${notifications.payload}->'tg' IS NOT NULL`,
      ),
    );
  let edited = 0;
  for (const row of rows) {
    const payload = row.payload as Record<string, unknown>;
    const tg = payload.tg as { chatId?: unknown; messageId?: unknown } | undefined;
    const chatId = Number(tg?.chatId);
    const messageId = Number(tg?.messageId);
    if (!Number.isFinite(chatId) || !Number.isInteger(messageId)) continue;
    const message = composeStaffMessage(row.type, payload, row.locale);
    const verdict = approvalVerdictLine(
      { verdict: input.verdict, reasons: input.reasons, decidedByName: input.decidedByName },
      row.locale,
    );
    const res = await editText({
      chatId,
      messageId,
      html: appendLine(message.html, verdict),
      replyMarkup: keyboardOf(message.urlRow ? [message.urlRow] : null),
    });
    if (res.ok) edited += 1;
    else logger.warn({ notificationId: row.id, description: res.description }, 'approval copy not closed');
  }
  return edited;
}

export async function unreadCount(userId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.channel, 'in_app'),
        isNull(notifications.readAt),
      ),
    );
  return Number(row?.n ?? 0);
}
