import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCases } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { kickTelegramDrain, queueStaffTelegram, reachOf } from '../../platform/notifications/staff';
import { readAgentCaseOpenCap, readAgentEscalateMinutes, readAgentWorkTime } from '../../platform/settings/service';
import { drawCaseCard, readCaseFacts, refreshCaseCard, type CaseFacts } from './case-card';
import { claimCaseCard, claimRoutedEscalation } from './cases';
import { agentInboxReady } from './config';
import { topicSpec } from './designations';
import type { AgentCaseClosedJob, AgentCaseRouteJob } from './queues';
import { notifyAfterFor, peopleFor, topicPeople, nextCaseAssigneeInTx } from './routing';
import {
  caseRoutedSql,
  claimRoute,
  climbRoutes,
  closeRoute,
  dueRoutes,
  openRoutes,
  openRoutesOf,
  releaseRoute,
  routeHoldersOf,
  type CaseRoute,
} from './routes';
import { seatSpeakers } from './speakers';
import { isWorkMoment, workMinutesBetween } from './work-clock';

/**
 * A question on its way through people (stage 3a P1): the card to whoever it was put to, in his own hour; whoever cannot
 * be reached passed over for the next one; and, fifteen WORKING minutes after the first card went, the head and the
 * deputy TOGETHER (his 5 a) — once, and nothing rings after that.
 *
 * It follows the ROWS and never the setting (judged P1-4): a question put to a colleague before the routing was switched
 * off still reaches him, still climbs, and still closes. The three selects of 1b that call the pair by themselves skip
 * such a case (`caseRoutedSql`), so nobody is rung by two clocks.
 *
 * Every step takes the CASE first and its places after (routes.ts), draws the card on the pool before the transaction,
 * and is safe to run twice: a place is claimed by compare-and-set and the climb by `escalated_at`.
 */

/** Past this many people passed over in one go, the head is asked: a list of nobody must not be walked for ever. */
const NEXT_PEOPLE_MAX = 5;

/** The people of a question's own flow — P3's hand-overs and P4's seller cards keep routes of their own shape. */
const isQuestion = (f: Pick<CaseFacts, 'kind'>) => f.kind === 'question';

/** Call everybody of this case whose hour has come. Returns how many cards were queued (a climb's included). */
export async function deliverCaseRoutes(caseId: string, now: Date = new Date()): Promise<number> {
  let queued = 0;
  for (let round = 0; round <= NEXT_PEOPLE_MAX; round++) {
    const due = await dueRoutes(now, 50, db, caseId);
    if (due.length === 0) break;
    const facts = await readCaseFacts(caseId);
    if (!facts || facts.status !== 'open' || !isQuestion(facts)) return queued;
    const reach = await reachOf(due.map((r) => r.userId), 'AgentCase');
    for (const route of due) {
      // The head and the deputy are never passed over: behind them there is nobody, and a question handed to them while
      // neither has a linked chat still stands on the AI's page — their place closed, it would have stood with no one.
      if ((route.step !== 'climb' && reach.get(route.userId) === 'no_chat') || !(await cardTo(route, facts, now))) await passOver(route, now);
      else queued++;
    }
    // Somebody was called, or somebody is waiting for his morning: the question has a person.
    if ((await openRoutesOf(caseId, db)).length > 0) continue;
    if (!(await callNext(facts, now))) {
      queued += await climbRoutedCase(caseId, now);
      break;
    }
  }
  if (queued > 0) await kickTelegramDrain();
  return queued;
}

/** One person's card and his claim, together. False: nobody was called — his row takes no message of this kind. */
async function cardTo(route: CaseRoute, facts: CaseFacts, now: Date): Promise<boolean> {
  const copy = await drawCaseCard(route.userId, facts, { deputy: false });
  let refused = false;
  await db
    .transaction(async (tx) => {
      const [row] = await tx.select({ status: agentCases.status, told: agentCases.toldRefusal }).from(agentCases).where(eq(agentCases.id, route.caseId)).for('update');
      if (row?.status !== 'open' || !(await claimRoute(route.id, now, tx))) return;
      const n = await queueStaffTelegram(tx, { userIds: [route.userId], type: 'AgentCase', text: copy.text, extra: copy.extra });
      // «Called» is a card in his chat, never a row nobody will send (judged P1-5): the claim goes with the rollback.
      if (n === 0 && route.step !== 'climb') {
        refused = true;
        throw new NobodyCalled();
      }
      await claimCaseCard(tx, route.caseId, now, row.told);
    })
    .catch((err: unknown) => {
      if (!(err instanceof NobodyCalled)) throw err;
    });
  return !refused;
}

class NobodyCalled extends Error {}

async function passOver(route: CaseRoute, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.select({ id: agentCases.id }).from(agentCases).where(eq(agentCases.id, route.caseId)).for('update');
    await closeRoute(route.id, now, tx);
  });
}

/**
 * The next of the topic's people, when everybody the question was put to is out of it (unreachable, or «menga tegishli
 * emas»). A sklad question never moves on to another warehouse's keeper: whoever holds the cargo was asked, and only the
 * head can say who else would know. False — nobody is left.
 */
async function callNext(facts: CaseFacts, now: Date): Promise<boolean> {
  if (facts.escalatedAt !== null || facts.topic === 'warehouse') return false;
  const [people, holders, cap, work, speakers] = await Promise.all([
    topicPeople(facts.topic),
    routeHoldersOf(facts.caseId, db),
    readAgentCaseOpenCap(),
    readAgentWorkTime(),
    seatSpeakers(facts.managerUserId),
  ]);
  const pair = [speakers.supervisor, speakers.deputy].filter((x): x is string => x !== null);
  const asked = new Set(holders.map((h) => h.userId));
  const pick = peopleFor({
    people: people.filter((p) => !asked.has(p.userId)),
    route: topicSpec(facts.topic).route,
    cap,
    calcAssignee: null,
    nearOnly: false,
    pair,
    now,
    work,
  });
  if (!pick.ok) return false;
  return db.transaction(async (tx) => {
    const one = pick.rota ? await nextCaseAssigneeInTx(tx, pick.userIds) : null;
    const users = pick.rota ? [one ?? pick.userIds[0]!] : pick.userIds;
    const added = await openRoutes(
      facts.caseId,
      users.map((userId) => ({ userId, step: 'first' as const, notifyAfter: notifyAfterFor(userId, { pair, now, work }) })),
      tx,
    );
    return added.length > 0;
  });
}

/**
 * The climb: the head and the deputy together, whoever of the two is named (judged P1-2) — neither named, the account
 * itself. Once per question (`escalated_at`). A person who already holds the card is not rung twice. Returns the cards queued.
 */
export async function climbRoutedCase(caseId: string, now: Date = new Date()): Promise<number> {
  const facts = await readCaseFacts(caseId);
  if (!facts || facts.status !== 'open' || facts.escalatedAt !== null || !isQuestion(facts)) return 0;
  const s = await seatSpeakers(facts.managerUserId);
  const pair = [s.supervisor, s.deputy].filter((x): x is string => x !== null);
  const to = pair.length > 0 ? pair : [s.account];
  const drawn = new Map<string, Awaited<ReturnType<typeof drawCaseCard>>>();
  for (const userId of to) drawn.set(userId, await drawCaseCard(userId, { ...facts, escalatedAt: now }, { deputy: false, calling: true }));
  const queued = await db.transaction(async (tx) => {
    if (!(await claimRoutedEscalation(tx, caseId, now))) return null;
    let n = 0;
    for (const userId of await climbRoutes(caseId, to, now, tx)) {
      const copy = drawn.get(userId)!;
      n += await queueStaffTelegram(tx, { userIds: [userId], type: 'AgentCase', text: copy.text, extra: copy.extra });
    }
    return n;
  });
  if (queued === null) return 0;
  if (queued === 0) logger.warn({ caseId }, '[agent] climbed question queued for nobody');
  await refreshCaseCard(caseId).catch((err: unknown) => logger.warn({ err, caseId }, '[agent] climbed question not redrawn'));
  await kickTelegramDrain();
  return queued;
}

/** The sweep's step: every card whose hour has come. */
export async function deliverDueRoutes(now: Date = new Date()): Promise<number> {
  if (!(await agentInboxReady())) return 0;
  const cases = [...new Set((await dueRoutes(now, 200, db)).map((r) => r.caseId))];
  let queued = 0;
  for (const id of cases) {
    try {
      queued += await deliverCaseRoutes(id, now);
    } catch (err) {
      logger.warn({ err, caseId: id }, '[agent] due question not delivered');
    }
  }
  return queued;
}

/**
 * The sweep's other step: a question its people left unanswered `agent_escalate_minutes` WORKING minutes after the first
 * card went; and, at any hour, one that has nobody left in it at all — its people were passed over and the worker died
 * before the head was asked.
 */
export async function climbWaitingRoutes(now: Date = new Date()): Promise<number> {
  if (!(await agentInboxReady())) return 0;
  const [minutes, work] = await Promise.all([readAgentEscalateMinutes(), readAgentWorkTime()]);
  const rows = await db
    .select({ id: agentCases.id })
    .from(agentCases)
    .where(and(eq(agentCases.status, 'open'), eq(agentCases.kind, 'question'), isNull(agentCases.escalatedAt), caseRoutedSql))
    .orderBy(asc(agentCases.askedAt))
    .limit(200);
  let climbed = 0;
  for (const { id } of rows) {
    try {
      const open = await openRoutesOf(id, db);
      const called = open.flatMap((r) => (r.notifiedAt ? [r.notifiedAt.getTime()] : []));
      const ripe = called.length > 0 && isWorkMoment(now, work) && workMinutesBetween(new Date(Math.min(...called)), now, work) >= minutes;
      if ((open.length === 0 || ripe) && (await climbRoutedCase(id, now)) > 0) climbed++;
    } catch (err) {
      logger.warn({ err, caseId: id }, '[agent] waiting question not climbed');
    }
  }
  return climbed;
}

/**
 * «↪️ Menga tegishli emas»: his place closes; when nobody is left, the next person is called, else the head — at once,
 * not at the clock's end. False: he holds no open place, or the question was settled a moment earlier.
 */
export async function releaseCase(caseId: string, userId: string, now: Date = new Date()): Promise<boolean> {
  const left = await db.transaction(async (tx) => {
    if (!(await releaseRoute(caseId, userId, now, tx))) return null;
    return (await openRoutesOf(caseId, tx)).length;
  });
  if (left === null) return false;
  if (left === 0) {
    const facts = await readCaseFacts(caseId);
    if (facts && (await callNext(facts, now))) await deliverCaseRoutes(caseId, now);
    else await climbRoutedCase(caseId, now);
  }
  await refreshCaseCard(caseId).catch((err: unknown) => logger.warn({ err, caseId }, '[agent] released question not redrawn'));
  return true;
}

/** Call the people whose hour has come on this case now, instead of waiting for the minute's sweep (`case_route`). */
export async function handleCaseRoute(job: AgentCaseRouteJob, now: Date = new Date()): Promise<{ outcome: string } | null> {
  const queued = await deliverCaseRoutes(job.caseId, now);
  return { outcome: queued > 0 ? 'called' : 'nobody_due' };
}

/** A case ended: its copies on everybody's phones are redrawn in words (`case_closed`). */
export async function handleCaseClosed(job: AgentCaseClosedJob): Promise<{ outcome: string } | null> {
  return { outcome: (await refreshCaseCard(job.caseId)) > 0 ? 'redrawn' : 'nothing_drawn' };
}

