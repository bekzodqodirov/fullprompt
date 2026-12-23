import { and, asc, count, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../platform/db/client';
import { agentCaseRoutes, agentCases } from '../../platform/db/schema';
import { agentInboxReadyOn } from './config';

/**
 * The ONE writer of `agent_case_routes` (0160, stage 3a): WHO a case waits on. The case itself stays one row with one
 * answer (cases.ts); a route is one person's place in it — called or not yet, answered, given back, or closed because
 * somebody else settled it. Whether a colleague may press or answer is read off his row here (`openRouteOf`) and never
 * off the designations: a row taken off «Kim javob beradi» at noon does not take away a question already on his phone.
 *
 * LOCK ORDER: the case, then its routes. Every function that needs both takes the case first, so an answer (case →
 * routes, inside `answerCase`) and a «Menga tegishli emas» on the same card wait for one another instead of deadlocking.
 *
 * Every function takes the caller's handle LAST and asks the 0160 probe on it: one migration behind it reads nothing and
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
 * The routes whose hour has come, CLAIMED: `notified_at` by compare-and-set, so two sweeps at once call each person
 * once. The claim comes before the card is queued — put both in one transaction, or hand a failed one back with
 * `unclaimRoute`. A route somebody is writing to this second is the next minute's.
 */
export async function claimDueRoutes(now: Date, limit: number, tx: Tx): Promise<CaseRoute[]> {
  if (!(await agentInboxReadyOn(tx))) return [];
  const due = tx
    .select({ id: agentCaseRoutes.id })
    .from(agentCaseRoutes)
    .innerJoin(agentCases, eq(agentCases.id, agentCaseRoutes.caseId))
    .where(
      and(
        isNull(agentCaseRoutes.notifiedAt),
        isNull(agentCaseRoutes.closedAt),
        lte(agentCaseRoutes.notifyAfter, now),
        eq(agentCases.status, 'open'),
      ),
    )
    .orderBy(asc(agentCaseRoutes.notifyAfter), asc(agentCaseRoutes.id))
    .limit(limit)
    .for('update', { of: agentCaseRoutes, skipLocked: true });
  return tx
    .update(agentCaseRoutes)
    .set({ notifiedAt: now })
    .where(inArray(agentCaseRoutes.id, due))
    .returning(ROUTE);
}

/** The same claim for one route whose hour is now (the case just opened, in working time). Null — not ours to call. */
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
export async function setRouteTask(routeId: string, taskId: string, handle: Db | Tx): Promise<void> {
  if (!(await agentInboxReadyOn(handle))) return;
  await handle.update(agentCaseRoutes).set({ taskId }).where(eq(agentCaseRoutes.id, routeId));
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
