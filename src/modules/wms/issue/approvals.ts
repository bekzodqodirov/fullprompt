import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { db, type Tx } from '../../platform/db/client';
import { clients, issueApprovals, users, warehouses } from '../../platform/db/schema';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { emitEvent } from '../../platform/events/service';
import { usersWithPermission } from '../../platform/notifications/service';
import { getSetting } from '../../platform/settings/service';
import { logger } from '../../platform/logger';
import { blockingDebtOf, clientBalanceUsd, deferredBalanceUsd } from '../finance/service';
import { DEBT_GRANT_CODES, debtGrantScope, mayGrantDebt, type MoneyActor } from '../finance/scope';
import { gatedAt, uncoveredBoxesOn, unpricedGate, unpricedReceiptsOn } from '../finance/unpriced';
import type { ApprovalQuestion } from './approval-covers';
import { ISSUABLE_STATUSES } from './parties';

/**
 * Phase 6: permission to issue to a debtor becomes a RECORD.
 *
 * Today's escalation is a phone call and a checkbox that "leaves no reason
 * and no end date" (docs/DEALS.md's own criticism of it). This gives the
 * at-the-gate override the same discipline a deal deferral already has: who
 * asked, who allowed, why, until when — and the gate re-checks all of it at
 * read time, never trusting a status field alone.
 *
 * The direct checkbox stays for the people allowed to decide standing at the
 * counter — a person allowed to decide should not petition themselves.
 *
 * WHO decides is one predicate since 0114 (the owner's 2a): `mayGrantDebt` —
 * the grant AND this client's ledger, so a seller decides for his own clients
 * and the admin and the accountant for everybody. The same predicate picks
 * who is pinged, filters /approvals and the dashboard's count, and refuses a
 * decision here, in the service, whichever door it came through.
 *
 * 0104 (the owner's Q3b) gives the same row a SECOND question: cartons with no
 * price («ruxsat berilmasa olib ketolmasin»), decided by the same people the
 * same way — «xuddi qarzdagidek». One row asks both, because the operator
 * presses one button and the decider reads one message; `unpriced_box_ids` is
 * the snapshot of cartons the decider was shown, like the debt's ceiling.
 */

export class ApprovalError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

/** The blocking figure, computed the same way the gate computes it. */
export async function blockingDebtUsd(clientId: string): Promise<number> {
  const [balance, deferred] = await Promise.all([
    clientBalanceUsd(clientId),
    deferredBalanceUsd(clientId),
  ]);
  return blockingDebtOf(balance, deferred);
}

/**
 * The cartons at this counter that the ban stops right now: uncovered,
 * landed by road after the gate instant, issuable, standing HERE. The same
 * fragment and the same `gatedAt` the gate itself asks (#513).
 */
async function gatedHere(clientId: string, warehouseId: string): Promise<{ boxId: string; receiptId: string }[]> {
  const gate = await unpricedGate();
  const issuable: readonly string[] = ISSUABLE_STATUSES;
  return (await uncoveredBoxesOn(db, { kind: 'client', clientId }, { landedOnly: true }))
    .filter(
      (box) =>
        box.warehouseId === warehouseId && issuable.includes(box.status) && gatedAt(box.roadLandedAt, gate),
    )
    .map((box) => ({ boxId: box.boxId, receiptId: box.receiptId }));
}

/**
 * Who is pinged about a request: exactly the people who may DECIDE it
 * (0114). Each holder's permission set is rebuilt from the editable grants —
 * only the codes `mayGrantDebt` reads (`DEBT_GRANT_CODES`) — and the
 * predicate itself answers, so the ping and the decision cannot disagree.
 *
 * The old filter subtracted the sellers of OTHER clients (0104) and nothing
 * else, which pinged the warehouse manager — a holder who reads no ledger and
 * now may not decide — about every debtor in the company.
 */
export async function approvalRecipients(clientId: string): Promise<string[]> {
  const [holders, client] = await Promise.all([
    Promise.all(DEBT_GRANT_CODES.map(async (code) => [code, await usersWithPermission(code)] as const)),
    db.query.clients.findFirst({ where: eq(clients.id, clientId), columns: { salesManagerId: true } }),
  ]);
  const grants = new Map<string, Set<string>>();
  for (const [code, ids] of holders) {
    for (const id of ids) grants.set(id, (grants.get(id) ?? new Set()).add(code));
  }
  const owner = { salesManagerId: client?.salesManagerId ?? null };
  return [...grants.entries()]
    .filter(([id, permissions]) => mayGrantDebt({ id, permissions }, owner))
    .map(([id]) => id);
}

export async function requestIssueApproval(
  /**
   * `note` is the request's REASON and is required (the owner's D5a,
   * 2026-10-07): the decider reads it in Telegram and on /approvals, and an
   * approval release carries it to the register, the lenta and the owner's
   * message. Required in the TYPE so every caller says one, and refused
   * blank below — the decider's own note stays optional.
   */
  input: { clientId: string; warehouseId: string; note: string },
  ctx: AuditContext,
): Promise<{ id: string }> {
  if (!ctx.actorId) throw new ApprovalError('unauthenticated');
  // First thing, before any read: a request without a reason writes nothing.
  const note = (input.note ?? '').trim();
  if (!note) throw new ApprovalError('note_required');
  const [debt, gated] = await Promise.all([
    blockingDebtUsd(input.clientId),
    gatedHere(input.clientId, input.warehouseId),
  ]);
  // Nothing to approve — the gate is already open on both questions.
  if (debt <= 0.009 && gated.length === 0) throw new ApprovalError('nothing_to_approve');
  const question: ApprovalQuestion = {
    debtUsd: debt > 0.009 ? debt : null,
    boxIds: gated.map((box) => box.boxId),
  };

  // One live QUESTION per (client, warehouse): a second pending row would
  // only split the deciders' attention across duplicates.
  const [pending] = await db
    .select({ id: issueApprovals.id })
    .from(issueApprovals)
    .where(
      and(
        eq(issueApprovals.clientId, input.clientId),
        eq(issueApprovals.warehouseId, input.warehouseId),
        eq(issueApprovals.status, 'pending'),
      ),
    )
    .limit(1);
  if (pending) throw new ApprovalError('already_requested');
  // «Already approved» only when a live approval COVERS today's question.
  // Refusing on ANY live approval was a dead end: a debt that grew past the
  // snapshot (or a carton that landed after it) is refused at the gate, and
  // the operator could not ask again until the stale row expired.
  const covering = await db.execute<{ id: string }>(sql`
    SELECT id FROM issue_approvals
     WHERE client_id = ${input.clientId} AND warehouse_id = ${input.warehouseId}
       AND ${approvalCoversSql(question)}
     LIMIT 1
  `);
  if (covering[0]) throw new ApprovalError('already_approved');

  const reasons: 'debt' | 'price' | 'both' =
    question.debtUsd !== null && question.boxIds.length > 0
      ? 'both'
      : question.debtUsd !== null
        ? 'debt'
        : 'price';
  const receiptIds = [...new Set(gated.map((box) => box.receiptId))];

  const [row] = await db
    .insert(issueApprovals)
    .values({
      clientId: input.clientId,
      warehouseId: input.warehouseId,
      // A price-only request stores 0 — never the client's negative ADVANCE,
      // which would read as money on /approvals and pull the dashboard's
      // «debt awaiting approval» sum down. The gate asks the debt clause only
      // when it needs a debt, and `0 >= debt − 0.009` is false there.
      blockingDebtUsd: String(Math.max(debt, 0)),
      unpricedBoxIds: question.boxIds,
      requestedBy: ctx.actorId,
      requestNote: note,
    })
    .returning({ id: issueApprovals.id });

  await writeAudit(db, { ...ctx, warehouseId: input.warehouseId }, {
    entityType: 'issue_approval',
    entityId: row!.id,
    action: 'create',
    after: {
      clientId: input.clientId,
      blockingDebtUsd: Math.max(debt, 0),
      note,
      ...(receiptIds.length ? { unpriced: { receiptIds, boxes: question.boxIds.length } } : {}),
    },
  });

  const [client, wh, requester, recipientIds, labels] = await Promise.all([
    db.query.clients.findFirst({ where: eq(clients.id, input.clientId) }),
    db.query.warehouses.findFirst({ where: eq(warehouses.id, input.warehouseId) }),
    db.query.users.findFirst({ where: eq(users.id, ctx.actorId) }),
    approvalRecipients(input.clientId),
    receiptIds.length
      ? unpricedReceiptsOn(db, { kind: 'receipts', receiptIds }, { state: 'off' })
      : Promise.resolve([]),
  ]);
  const perReceipt = new Map<string, number>();
  for (const box of gated) perReceipt.set(box.receiptId, (perReceipt.get(box.receiptId) ?? 0) + 1);
  // The trucks are frozen as {code, plate} and NAMED by the renderer
  // (`truckName`, 2026-12-10), never pre-joined here: the code stays a key in
  // the payload, and an event written before this froze a joined string of
  // bare codes, which the renderer still prints as it was.
  const unpriced = labels.slice(0, 5).map((r) => ({
    number: r.number ?? '—',
    trucks: r.arrivalTrucks.map((t) => ({ code: t.code, plate: arrivalTruckOf(t).plate })),
    boxes: perReceipt.get(r.receiptId) ?? r.boxes,
  }));
  await emitEvent(db, {
    type: 'DebtApprovalRequested',
    payload: {
      approvalId: row!.id,
      clientId: input.clientId,
      clientCode: client?.clientCode ?? '',
      clientName: client?.name ?? '',
      warehouseCode: wh?.code ?? '',
      blockingDebtUsd: Math.max(debt, 0),
      requestedByName: requester?.fullName ?? '',
      note,
      // 0104: which question(s) this is, the cartons with no price by prixod,
      // and who is told (the platform reads `recipientIds` when present — it
      // must not import the money rule to compute it itself).
      reasons,
      unpriced,
      unpricedMore: Math.max(0, labels.length - unpriced.length),
      recipientIds,
    },
    entityType: 'issue_approval',
    entityId: row!.id,
    actorId: ctx.actorId,
  });
  return { id: row!.id };
}

export async function decideIssueApproval(
  input: { approvalId: string; verdict: 'approved' | 'refused'; note?: string },
  ctx: AuditContext,
  /**
   * WHO is deciding, asked by the service (0114): REQUIRED, because an
   * optional one fails open (#790) — the web page and the bot both pass it.
   */
  decider: MoneyActor,
): Promise<void> {
  if (!ctx.actorId) throw new ApprovalError('unauthenticated');
  const row = await db.query.issueApprovals.findFirst({
    where: eq(issueApprovals.id, input.approvalId),
  });
  if (!row) throw new ApprovalError('not_found');
  // Single-shot, like a plan verdict: the second decider learns the question
  // is closed instead of silently overwriting the first answer.
  if (row.status !== 'pending') throw new ApprovalError('already_decided');
  // A seller decides for his own clients only (the owner's 2a). Read at the
  // press, so a client reassigned meanwhile is decided by his NEW seller, and
  // an old Telegram copy on a phone that may no longer decide is refused in
  // words. BEFORE the claim — a refusal must leave the row pending for the
  // person who may answer it.
  const owner = await db.query.clients.findFirst({
    where: eq(clients.id, row.clientId),
    columns: { salesManagerId: true },
  });
  if (!mayGrantDebt(decider, { salesManagerId: owner?.salesManagerId ?? null })) {
    throw new ApprovalError('not_your_client');
  }

  const ttlHours = Number(await getSetting('debt_approval_ttl_hours')) || 24;
  const expiresAt =
    input.verdict === 'approved' ? new Date(Date.now() + ttlHours * 3_600_000) : null;
  // The status read above is a CHECK, not a lock: two deciders pressing at
  // once (the web page and a Telegram copy, round C made the copies live
  // longer) both passed it and the second silently overwrote the first
  // answer. The UPDATE is the claim — only a row still pending moves, and
  // the loser hears «allaqachon hal qilingan».
  const claimed = await db
    .update(issueApprovals)
    .set({
      status: input.verdict,
      decidedBy: ctx.actorId,
      decidedAt: new Date(),
      decisionNote: input.note?.trim() || null,
      expiresAt,
    })
    .where(and(eq(issueApprovals.id, input.approvalId), eq(issueApprovals.status, 'pending')))
    .returning({ id: issueApprovals.id });
  if (claimed.length === 0) throw new ApprovalError('already_decided');

  await writeAudit(db, { ...ctx, warehouseId: row.warehouseId }, {
    entityType: 'issue_approval',
    entityId: input.approvalId,
    action: 'status_change',
    before: { status: 'pending' },
    after: { status: input.verdict, note: input.note?.trim() || null, expiresAt },
  });

  const [client, deciderUser] = await Promise.all([
    db.query.clients.findFirst({ where: eq(clients.id, row.clientId) }),
    db.query.users.findFirst({ where: eq(users.id, ctx.actorId) }),
  ]);
  await emitEvent(db, {
    type: 'DebtApprovalDecided',
    payload: {
      approvalId: input.approvalId,
      verdict: input.verdict,
      clientId: row.clientId,
      clientCode: client?.clientCode ?? '',
      clientName: client?.name ?? '',
      requestedBy: row.requestedBy,
      // The answer names the question it answers (0104): a price-only
      // permission must not read «qarzdorga berish».
      reasons: approvalReasons(row),
      decidedByName: deciderUser?.fullName ?? '',
      note: input.note?.trim() || null,
    },
    entityType: 'issue_approval',
    entityId: input.approvalId,
    actorId: ctx.actorId,
  });

  // Every decider's Telegram copy is closed with the verdict (round C) — from
  // HERE, the one place both doors reach, so a web decision retires the
  // phones' buttons exactly as a bot press does. After the write, off the
  // caller's path (a web action or the bot's sequential poller), each edit on
  // the sender's short deadline; a failure is a log line, never the decision.
  void retireCopiesOf(row, input.verdict, deciderUser?.fullName ?? '');
}

/** Which question(s) a request asked — the words its answer is written in. */
export function approvalReasons(row: {
  blockingDebtUsd: string | number | null;
  unpricedBoxIds: string[] | null;
}): 'both' | 'price' | 'debt' {
  const unpriced = (row.unpricedBoxIds ?? []).length > 0;
  if (Number(row.blockingDebtUsd) > 0.009 && unpriced) return 'both';
  return unpriced ? 'price' : 'debt';
}

async function retireCopiesOf(
  row: typeof issueApprovals.$inferSelect,
  verdict: 'approved' | 'refused',
  decidedByName: string,
): Promise<void> {
  try {
    const { retireApprovalCopies } = await import('../../platform/notifications/service');
    // Everyone who could have been sent one: the request goes to the holders
    // of the grant (or a narrower list of them), so this is the superset.
    const userIds = await usersWithPermission('finance.debt_override');
    await retireApprovalCopies({
      approvalId: row.id,
      since: row.requestedAt,
      userIds,
      verdict,
      reasons: approvalReasons(row),
      decidedByName,
    });
  } catch (err) {
    logger.warn({ err, approvalId: row.id }, 'approval copies not closed');
  }
}

/**
 * How a request stands, for a button pressed on one of its copies (round C):
 * null while nobody has decided. A CONSUMED approval was approved and then
 * spent on a handover — to the person holding the copy it is still «ruxsat».
 */
export async function approvalVerdict(approvalId: string): Promise<{
  verdict: 'approved' | 'refused';
  reasons: 'both' | 'price' | 'debt';
  decidedByName: string | null;
} | null> {
  const [found] = await db
    .select({
      status: issueApprovals.status,
      blockingDebtUsd: issueApprovals.blockingDebtUsd,
      unpricedBoxIds: issueApprovals.unpricedBoxIds,
      decidedByName: users.fullName,
    })
    .from(issueApprovals)
    .leftJoin(users, eq(users.id, issueApprovals.decidedBy))
    .where(eq(issueApprovals.id, approvalId))
    .limit(1);
  if (!found || found.status === 'pending') return null;
  return {
    verdict: found.status === 'refused' ? 'refused' : 'approved',
    reasons: approvalReasons(found),
    decidedByName: found.decidedByName ?? null,
  };
}

/**
 * The SQL twin of `approvalCovers` (approval-covers.ts) — ONE builder for
 * every SQL caller, so the gate's lock and the request's «already approved»
 * ask the same thing the screen asks. The box list is bound as ONE JSON
 * string cast to jsonb (a JS array bound into raw sql is not a postgres
 * array), and `@>` is containment: every asked carton was in the snapshot.
 */
export function approvalCoversSql(q: ApprovalQuestion): SQL {
  const debt = q.debtUsd === null ? sql`` : sql`AND blocking_debt_usd >= ${q.debtUsd} - 0.009`;
  const boxes = q.boxIds.length ? sql`AND unpriced_box_ids @> ${JSON.stringify(q.boxIds)}::jsonb` : sql``;
  return sql`(status = 'approved' AND expires_at > now() ${debt} ${boxes})`;
}

/**
 * Find and LOCK a live approval that covers this issue. FOR UPDATE, so two
 * phones cannot spend one permission; the debt bound refuses a debt that GREW
 * past the approved snapshot — that is a different debt, and the person who
 * approved $100 never saw $150 — and the box bound refuses a carton the
 * decider was never shown (0104). Two steps (lock here, consume after the
 * handover row exists) because the consumed row carries an FK to the
 * handover — inside one transaction the pair is still atomic.
 */
export async function lockLiveApproval(
  tx: Tx,
  input: { clientId: string; warehouseId: string; question: ApprovalQuestion },
): Promise<string | null> {
  const rows = await tx.execute<{ id: string }>(sql`
    SELECT id FROM issue_approvals
    WHERE client_id = ${input.clientId}
      AND warehouse_id = ${input.warehouseId}
      AND ${approvalCoversSql(input.question)}
    ORDER BY decided_at DESC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  `);
  return rows[0]?.id ?? null;
}

/** The second half: the locked approval is spent on this handover. */
export async function markApprovalConsumed(
  tx: Tx,
  approvalId: string,
  handoverId: string,
): Promise<void> {
  await tx
    .update(issueApprovals)
    .set({ status: 'consumed', consumedHandoverId: handoverId, consumedAt: new Date() })
    .where(eq(issueApprovals.id, approvalId));
}

/**
 * The pair's live approval state, for the issue screen's banner. The newest
 * live row, as it always was, now with its carton snapshot — the SCREEN
 * decides whether it covers the selected boxes (`approvalCovers`), so an
 * approval that does not says «yangidan so'rang» instead of «ruxsat berildi».
 */
export async function approvalStateFor(
  clientId: string,
  warehouseId: string,
): Promise<{
  id: string;
  status: string;
  expiresAt: Date | null;
  blockingDebtUsd: number;
  unpricedBoxIds: string[];
} | null> {
  const [row] = await db
    .select()
    .from(issueApprovals)
    .where(
      and(
        eq(issueApprovals.clientId, clientId),
        eq(issueApprovals.warehouseId, warehouseId),
        sql`${issueApprovals.status} IN ('pending', 'approved')`,
      ),
    )
    .orderBy(desc(issueApprovals.requestedAt))
    .limit(1);
  if (!row) return null;
  if (row.status === 'approved' && (!row.expiresAt || row.expiresAt.getTime() <= Date.now())) {
    return null; // lapsed unused — the screen offers a fresh request
  }
  return {
    id: row.id,
    status: row.status,
    expiresAt: row.expiresAt,
    blockingDebtUsd: Number(row.blockingDebtUsd),
    unpricedBoxIds: row.unpricedBoxIds ?? [],
  };
}

/**
 * Everything a decider needs to answer from one small screen — only the
 * requests THIS viewer may decide (0114): the dashboard's count and
 * /approvals read it, so a seller sees his own clients' requests and a
 * warehouse manager none. `viewer` is REQUIRED (#790).
 */
export async function pendingApprovals(viewer: MoneyActor) {
  const scope = debtGrantScope(viewer);
  if (scope === 'none') return [];
  return db
    .select({
      id: issueApprovals.id,
      requestedAt: issueApprovals.requestedAt,
      requestNote: issueApprovals.requestNote,
      blockingDebtUsd: issueApprovals.blockingDebtUsd,
      unpricedBoxIds: issueApprovals.unpricedBoxIds,
      clientId: issueApprovals.clientId,
      clientCode: clients.clientCode,
      clientName: clients.name,
      warehouseCode: warehouses.code,
      requestedByName: users.fullName,
    })
    .from(issueApprovals)
    .innerJoin(clients, eq(issueApprovals.clientId, clients.id))
    .innerJoin(warehouses, eq(issueApprovals.warehouseId, warehouses.id))
    .innerJoin(users, eq(issueApprovals.requestedBy, users.id))
    .where(
      and(
        eq(issueApprovals.status, 'pending'),
        scope === 'all' ? undefined : eq(clients.salesManagerId, scope.ownerId),
      ),
    )
    .orderBy(desc(issueApprovals.requestedAt));
}

/**
 * One truck an unpriced prixod arrived on: the code is the key and the
 * pricing door's link, the plate is printed beside it (`truckName`,
 * 2026-12-10). The plate is read beside the code by `unpricedReceiptsOn`
 * (finance/unpriced.ts); a reader that does not carry it yet reads as «no
 * plate typed» rather than failing the request.
 */
export interface ApprovalTruck {
  batchId: string;
  code: string;
  plate: string | null;
}

export function arrivalTruckOf(t: { batchId: string; code: string; plate?: string | null }): ApprovalTruck {
  return { batchId: t.batchId, code: t.code, plate: t.plate ?? null };
}

export interface ApprovalUnpricedLine {
  receiptId: string;
  number: string | null;
  /** The trucks whose landing brought the still-uncovered cartons in — the pricing door. */
  arrivalTrucks: ApprovalTruck[];
  /** Cartons of the snapshot that still have no price. 0 = priced meanwhile. */
  stillBoxes: number;
  snapshotBoxes: number;
}

/**
 * The price half of each pending request, as /approvals prints it: the
 * snapshot's prixods, how many of their cartons are STILL uncovered, and
 * where to price them. ONE read over every pending row's cartons (#432) —
 * the same fragment the gate asks, so «✅ narx qo'yildi» here means the
 * counter will let that carton go without this approval.
 */
export async function approvalUnpricedDetail(
  rows: { id: string; unpricedBoxIds: string[] | null }[],
): Promise<Map<string, ApprovalUnpricedLine[]>> {
  const out = new Map<string, ApprovalUnpricedLine[]>();
  const allIds = [...new Set(rows.flatMap((row) => row.unpricedBoxIds ?? []))];
  if (allIds.length === 0) return out;
  const idList = sql.join(
    allIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const [owners, still] = await Promise.all([
    db.execute<{ box_id: string; receipt_id: string; number: string | null }>(sql`
      SELECT b.id AS box_id, r.id AS receipt_id, r.number
        FROM boxes b JOIN receipt_lots rl ON rl.id = b.lot_id JOIN receipts r ON r.id = rl.receipt_id
       WHERE b.id IN (${idList})
    `),
    uncoveredBoxesOn(db, { kind: 'boxes', boxIds: allIds }, { landedOnly: true }),
  ]);
  const stillIds = new Set(still.map((box) => box.boxId));
  const receiptOf = new Map(owners.map((row) => [row.box_id, row]));
  const openReceipts = [...new Set(still.map((box) => box.receiptId))];
  const trucks = new Map(
    (openReceipts.length
      ? await unpricedReceiptsOn(db, { kind: 'receipts', receiptIds: openReceipts }, { state: 'off' })
      : []
    ).map((row) => [row.receiptId, row.arrivalTrucks.map(arrivalTruckOf)]),
  );
  for (const row of rows) {
    const lines = new Map<string, ApprovalUnpricedLine>();
    for (const boxId of row.unpricedBoxIds ?? []) {
      const owner = receiptOf.get(boxId);
      if (!owner) continue;
      const line = lines.get(owner.receipt_id) ?? {
        receiptId: owner.receipt_id,
        number: owner.number,
        arrivalTrucks: trucks.get(owner.receipt_id) ?? [],
        stillBoxes: 0,
        snapshotBoxes: 0,
      };
      line.snapshotBoxes += 1;
      if (stillIds.has(boxId)) line.stillBoxes += 1;
      lines.set(owner.receipt_id, line);
    }
    if (lines.size) out.set(row.id, [...lines.values()]);
  }
  return out;
}
