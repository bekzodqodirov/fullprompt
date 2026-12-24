import { and, asc, count, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../platform/db/client';
import { agentCaseRoutes, agentCases } from '../../platform/db/schema';
import { agentInboxReadyOn } from './config';

/**
 * The ONE writer of `agent_case_routes` (0165, stage 3a): WHO a case waits on. The case itself stays one row with one
 * answer (cases.ts); a route is one person's place in it — called or not yet, answered, given back, or closed because
 * somebody else settled it. Whether a colleague may press or answer is read off his row here (`openRouteOf`) and never
 * off the designations: a row taken off «Kim javob beradi» at noon does not take away a question already on his phone.
 *
 * LOCK ORDER: the case, then its routes. Every function that needs both takes the case first, so an answer (case →
 * routes, inside `answerCase`) and a «Menga tegishli emas» on the same card wait for one another instead of deadlocking.
 *
 * Every function takes the caller's handle LAST and asks the 0165 probe on it: one migration behind it reads nothing and
 * writes nothing, and a case lives exactly as in 1b.
 */

export type RouteStep = 'first' | 'climb' | 'seller';

export interface NewRoute {
  userId: string;
  step: RouteStep;
  /** When he may be called: now, or the next working moment (his 4 a — a colleague's card waits for the morning). */
  notifyAfter: Date;
}

export interface CaseRoute {
  id: string;
  caseId: string;
  userId: string;
  step: RouteStep;
  notifyAfter: Date;
  notifiedAt: Date | null;
  taskId: string | null;
}

const ROUTE = {
  id: agentCaseRoutes.id,
  caseId: agentCaseRoutes.caseId,
  userId: agentCaseRoutes.userId,
  step: sql<RouteStep>`${agentCaseRoutes.step}`,
  notifyAfter: agentCaseRoutes.notifyAfter,
  notifiedAt: agentCaseRoutes.notifiedAt,
  taskId: agentCaseRoutes.taskId,
};

/** The case, locked, while it is still open — false when it has been settled (nobody is called to a settled case). */
async function lockOpenCase(caseId: string, tx: Tx): Promise<boolean> {
  const [row] = await tx
    .select({ status: agentCases.status })
    .from(agentCases)
    .where(eq(agentCases.id, caseId))
    .for('update');
  return row?.status === 'open';
}

/**
 * Put people on an OPEN case. One row per person for the case's whole life (`agent_case_routes_person_unique`): somebody
 * already on it — called earlier, or who gave it back — is not called a second time, and is absent from the answer.
 * Returns the users actually added; a caller that must reach SOMEBODY reads the length.
 */
export async function openRoutes(caseId: string, routes: readonly NewRoute[], tx: Tx): Promise<string[]> {
  if (routes.length === 0 || !(await agentInboxReadyOn(tx))) return [];
  if (!(await lockOpenCase(caseId, tx))) return [];
  const rows = await tx
    .insert(agentCaseRoutes)
    .values(routes.map((r) => ({ caseId, userId: r.userId, step: r.step, notifyAfter: r.notifyAfter })))
    .onConflictDoNothing()
    .returning({ userId: agentCaseRoutes.userId });
  return rows.map((r) => r.userId);
}

/**
 * Call people a SECOND kind of time: the climb (his «15 daqiqa», the head and the deputy together) and every hand-back to
 * them. Unlike `openRoutes` a place that was CLOSED is opened again as a `climb` one — somebody who had given the question
 * back, or whose answer could not be used, is asked now as the head he is; a place still open is left alone, so nobody
 * who already holds the card is rung for it twice. Returns whom a card is owed to.
 *
 * `called: false` — the caller queues no card itself: a new place waits for `deliverCaseRoutes`, and one who was called
 * before keeps his stamp (his copy is redrawn, and the notice that says why the question is back is the caller's).
 */
export async function climbRoutes(caseId: string, userIds: readonly string[], now: Date, tx: Tx, opts: { called: boolean } = { called: true }): Promise<string[]> {
  if (userIds.length === 0 || !(await agentInboxReadyOn(tx))) return [];
  if (!(await lockOpenCase(caseId, tx))) return [];
  const rows = await tx
    .insert(agentCaseRoutes)
    .values([...new Set(userIds)].map((userId) => ({ caseId, userId, step: 'climb', notifyAfter: now, notifiedAt: opts.called ? now : null })))
    .onConflictDoUpdate({
      target: [agentCaseRoutes.caseId, agentCaseRoutes.userId],
      set: { step: 'climb', notifyAfter: now, ...(opts.called ? { notifiedAt: now } : {}), closedAt: null, answeredAt: null, releasedAt: null },
      setWhere: isNotNull(agentCaseRoutes.closedAt),
    })
    .returning({ userId: agentCaseRoutes.userId });
  return rows.map((r) => r.userId);
}

/** The colleagues' places in these cases close, the pair's own stay: a question handed over to the head (judged P2-2, L3). */
export async function closeColleagueRoutes(caseIds: readonly string[], now: Date, tx: Tx): Promise<string[]> {
  if (caseIds.length === 0 || !(await agentInboxReadyOn(tx))) return [];
  const rows = await tx
    .update(agentCaseRoutes)
    .set({ closedAt: now })
    .where(
      and(
        inArray(agentCaseRoutes.caseId, [...caseIds]),
        inArray(agentCaseRoutes.step, ['first', 'seller']),
        isNull(agentCaseRoutes.closedAt),
      ),
    )
    .returning({ userId: agentCaseRoutes.userId });
  return rows.map((r) => r.userId);
}

/** One person's place closed because he cannot be reached (no linked chat any more): not «gave it back», not answered. */
export async function closeRoute(routeId: string, now: Date, tx: Tx): Promise<boolean> {
  if (!(await agentInboxReadyOn(tx))) return false;
  const rows = await tx
    .update(agentCaseRoutes)
    .set({ closedAt: now })
    .where(and(eq(agentCaseRoutes.id, routeId), isNull(agentCaseRoutes.closedAt)))
    .returning({ id: agentCaseRoutes.id });
  return rows.length > 0;
}

/**
 * The routes whose hour has come and whose card has not gone, read — never claimed here: the delivery locks the CASE
 * first and only then claims the place (`claimRoute`), and a claim taken over the list would hold the places before the
 * cases they stand on, the wrong way round for an answer landing in the same second.
 */
export async function dueRoutes(now: Date, limit: number, handle: Db | Tx, caseId?: string): Promise<CaseRoute[]> {
  if (!(await agentInboxReadyOn(handle))) return [];
  return handle
    .select(ROUTE)
    .from(agentCaseRoutes)
    .innerJoin(agentCases, eq(agentCases.id, agentCaseRoutes.caseId))
    .where(
      and(
        isNull(agentCaseRoutes.notifiedAt),
        isNull(agentCaseRoutes.closedAt),
        lte(agentCaseRoutes.notifyAfter, now),
        eq(agentCases.status, 'open'),
        caseId ? eq(agentCaseRoutes.caseId, caseId) : undefined,
      ),
    )
    .orderBy(asc(agentCaseRoutes.notifyAfter), asc(agentCaseRoutes.id))
    .limit(limit);
}

/**
 * «This case goes by ROUTES»: any row, closed ones included — the fact, never the setting (judged P1-4). The three
 * selects of 1b that call the pair by themselves (a card a run left out, the climb to the deputy, the half-hour
 * reminder) leave such a case to its own clock; asked only where the table is (`agentInboxReady`).
 */
export const caseRoutedSql = sql<boolean>`EXISTS (SELECT 1 FROM agent_case_routes cr WHERE cr.case_id = ${agentCases}.id)`;

export interface RouteHolder {
  userId: string;
  step: RouteStep;
  open: boolean;
  notifiedAt: Date | null;
  answered: boolean;
  released: boolean;
  /** His place is a hand-over's task: the case ends with it, never on the card. */
  task: boolean;
}

/** Everybody who was ever put on the case, in order — whose copies are redrawn, and who may still speak on it. */
export async function routeHoldersOf(caseId: string, handle: Db | Tx): Promise<RouteHolder[]> {
  if (!(await agentInboxReadyOn(handle))) return [];
  const rows = await handle
    .select({
      userId: agentCaseRoutes.userId,
      step: sql<RouteStep>`${agentCaseRoutes.step}`,
      closedAt: agentCaseRoutes.closedAt,
      notifiedAt: agentCaseRoutes.notifiedAt,
      answeredAt: agentCaseRoutes.answeredAt,
      releasedAt: agentCaseRoutes.releasedAt,
      taskId: agentCaseRoutes.taskId,
    })
    .from(agentCaseRoutes)
    .where(eq(agentCaseRoutes.caseId, caseId))
    .orderBy(asc(agentCaseRoutes.createdAt), asc(agentCaseRoutes.id));
  return rows.map((r) => ({
    userId: r.userId,
    step: r.step,
    open: r.closedAt === null,
    notifiedAt: r.notifiedAt,
    answered: r.answeredAt !== null,
    released: r.releasedAt !== null,
    task: r.taskId !== null,
  }));
}

/**
 * The claim of one place before its card is queued: `notified_at` by compare-and-set, so two sweeps at once call each
 * person once. In the caller's transaction, AFTER the case's own lock. Null — not ours to call.
 */
export async function claimRoute(routeId: string, now: Date, tx: Tx): Promise<CaseRoute | null> {
  if (!(await agentInboxReadyOn(tx))) return null;
  const [row] = await tx
    .update(agentCaseRoutes)
    .set({ notifiedAt: now })
    .where(
      and(
        eq(agentCaseRoutes.id, routeId),
        isNull(agentCaseRoutes.notifiedAt),
        isNull(agentCaseRoutes.closedAt),
        lte(agentCaseRoutes.notifyAfter, now),
      ),
    )
    .returning(ROUTE);
  return row ?? null;
}

/** The card could not be queued: the claim given back, pinned on its own stamp so a later claim is left alone. */
export async function unclaimRoute(routeId: string, claimedAt: Date, handle: Db | Tx): Promise<void> {
  if (!(await agentInboxReadyOn(handle))) return;
  await handle
    .update(agentCaseRoutes)
    .set({ notifiedAt: null })
    .where(
      and(
        eq(agentCaseRoutes.id, routeId),
        eq(agentCaseRoutes.notifiedAt, claimedAt),
        isNull(agentCaseRoutes.notificationId),
        isNull(agentCaseRoutes.closedAt),
      ),
    );
}

/** Which notification row carries this person's card (its copies are redrawn, and a swipe-reply is resolved, by it). */
export async function setRouteNotification(routeId: string, notificationId: string, handle: Db | Tx): Promise<void> {
  if (!(await agentInboxReadyOn(handle))) return;
  await handle.update(agentCaseRoutes).set({ notificationId }).where(eq(agentCaseRoutes.id, routeId));
}

/** The task a hand-over gave this person (P3). */
export async function setRouteTask(routeId: string, taskId: string, now: Date, handle: Db | Tx): Promise<boolean> {
  if (!(await agentInboxReadyOn(handle))) return false;
  // Compare-and-set: two finishers of one hand-over bind ONE task (judged P3-1). The task's own message is his notice.
  const rows = await handle
    .update(agentCaseRoutes)
    .set({ taskId, notifiedAt: sql`coalesce(${agentCaseRoutes.notifiedAt}, ${now.toISOString()}::timestamptz)` })
    .where(and(eq(agentCaseRoutes.id, routeId), isNull(agentCaseRoutes.taskId), isNull(agentCaseRoutes.closedAt)))
    .returning({ id: agentCaseRoutes.id });
  return rows.length > 0;
}

/**
 * «Menga tegishli emas»: he steps out of an open case. `false` — he holds no open place in it, or it was settled a
 * moment earlier (the answer won). The case is untouched: whoever pressed next, or the climb, is the caller's to decide,
 * and `openRoutesOf` in the same transaction says whether anybody is left.
 */
export async function releaseRoute(caseId: string, userId: string, now: Date, tx: Tx): Promise<boolean> {
  if (!(await agentInboxReadyOn(tx))) return false;
  if (!(await lockOpenCase(caseId, tx))) return false;
  const rows = await tx
    .update(agentCaseRoutes)
    .set({ releasedAt: now, closedAt: now })
    .where(and(eq(agentCaseRoutes.caseId, caseId), eq(agentCaseRoutes.userId, userId), isNull(agentCaseRoutes.closedAt)))
    .returning({ id: agentCaseRoutes.id });
  return rows.length > 0;
}

/**
 * The cases left `open`: every place in them closes, in the SAME transaction as the status (cases.ts calls this — no
 * other caller should have to). With `answeredBy`, that person's own place says he answered; an answer by somebody who
 * holds none (the supervisor over a colleague's question) closes the others and is recorded on the case alone.
 */
export async function closeRoutes(
  caseIds: readonly string[],
  now: Date,
  end: { answeredBy: string } | null,
  tx: Tx,
): Promise<void> {
  if (caseIds.length === 0 || !(await agentInboxReadyOn(tx))) return;
  const at = now.toISOString();
  await tx
    .update(agentCaseRoutes)
    .set({
      closedAt: now,
      ...(end === null
        ? {}
        : { answeredAt: sql`CASE WHEN ${agentCaseRoutes.userId} = ${end.answeredBy}::uuid THEN ${at}::timestamptz END` }),
    })
    .where(and(inArray(agentCaseRoutes.caseId, [...caseIds]), isNull(agentCaseRoutes.closedAt)));
}

/**
 * An answer no reply could be written from (`reopenAnsweredCase`): the case is open again, and so are the places the
 * answer closed. Whoever had given it back stays out. `notified_at` is kept — he has the card, and the notice that says
 * why is the caller's; a second ring would be the same question twice.
 */
export async function reopenRoutes(caseId: string, tx: Tx): Promise<void> {
  if (!(await agentInboxReadyOn(tx))) return;
  await tx
    .update(agentCaseRoutes)
    .set({ closedAt: null, answeredAt: null })
    .where(and(eq(agentCaseRoutes.caseId, caseId), isNotNull(agentCaseRoutes.closedAt), isNull(agentCaseRoutes.releasedAt)));
}

/**
 * Was the answer a COLLEAGUE's — somebody the question was put to, who does not speak for the account? Asked of the ROW:
 * an answer given in the pair's own flow (no places at all) is never one, whoever has been taken off the pair since.
 */
export async function answeredByColleague(caseId: string, answeredBy: string | null, pair: readonly (string | null)[], handle: Db | Tx): Promise<boolean> {
  if (answeredBy === null) return false;
  const by = answeredBy.toLowerCase();
  if (pair.some((p) => p?.toLowerCase() === by)) return false;
  return (await routeHoldersOf(caseId, handle)).some((h) => h.userId.toLowerCase() === by);
}

/** This person's OPEN place in the case — what a door asks («may he press, may he answer?»). Null: none. */
export async function openRouteOf(caseId: string, userId: string, handle: Db | Tx): Promise<CaseRoute | null> {
  if (!(await agentInboxReadyOn(handle))) return null;
  const [row] = await handle
    .select(ROUTE)
    .from(agentCaseRoutes)
    .where(and(eq(agentCaseRoutes.caseId, caseId), eq(agentCaseRoutes.userId, userId), isNull(agentCaseRoutes.closedAt)))
    .limit(1);
  return row ?? null;
}

/** Everybody a case still waits on, in the order they were put there. */
export async function openRoutesOf(caseId: string, handle: Db | Tx): Promise<CaseRoute[]> {
  if (!(await agentInboxReadyOn(handle))) return [];
  return handle
    .select(ROUTE)
    .from(agentCaseRoutes)
    .where(and(eq(agentCaseRoutes.caseId, caseId), isNull(agentCaseRoutes.closedAt)))
    .orderBy(asc(agentCaseRoutes.createdAt), asc(agentCaseRoutes.id));
}

/** How many open cases each of these people holds a place in (the cap, `agent_case_open_cap`). Nobody absent: 0. */
export async function openRouteCounts(userIds: readonly string[], handle: Db | Tx): Promise<Map<string, number>> {
  const out = new Map(userIds.map((id) => [id, 0]));
  if (userIds.length === 0 || !(await agentInboxReadyOn(handle))) return out;
  const rows = await handle
    .select({ userId: agentCaseRoutes.userId, n: count() })
    .from(agentCaseRoutes)
    // Through the case (judged P2-5): a place is open while its QUESTION is. Seven writers end a case, and one that forgot
    // the places would have filled a colleague's cap with dead questions until nobody asked him anything.
    .innerJoin(agentCases, eq(agentCases.id, agentCaseRoutes.caseId))
    .where(and(inArray(agentCaseRoutes.userId, [...userIds]), isNull(agentCaseRoutes.closedAt), eq(agentCases.status, 'open')))
    .groupBy(agentCaseRoutes.userId);
  for (const r of rows) out.set(r.userId, r.n);
  return out;
}
