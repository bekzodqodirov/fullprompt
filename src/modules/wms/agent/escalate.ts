import { and, asc, eq, isNull, lte, ne, not, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCases, agentDrafts } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { kickTelegramDrain, queueStaffTelegram } from '../../platform/notifications/staff';
import { readAgentEscalateMinutes, readAgentWorkTime } from '../../platform/settings/service';
import { countingDownSql } from './auto-send';
import { agentCardDrawer, refreshAgentCard } from './card-io';
import { climbCaseCard } from './case-card';
import { agentAutoReady, agentEngineReady, agentInboxReady } from './config';
import { caseRoutedSql } from './routes';
import { cardSightFor, mayApprove, seatFacts, seatSpeakers, speakersOf } from './speakers';
import { isWorkMoment, workMinutesBetween } from './work-clock';

/**
 * The CLIMB (stage 1b P3, his 5 b; docs/ai-toliq/qurish/STAGE-1B-1C.md §4.3): a card of the AI seat that waits for a
 * person and has waited `agent_escalate_minutes` of WORKING time (`agent_work_hours` / `agent_work_days`, Tashkent;
 * work-clock) unanswered goes to the DEPUTY too — the same card, drawn at the deputy's own sight (law 4) and without
 * the supervisor's right to teach. The supervisor keeps his copy; the first press on either wins (decide.ts's own
 * compare-and-set), and every copy is redrawn by `refreshAgentCard` — the other one closes with the decision on it.
 *
 * Only the seat climbs, and only while its pair has BOTH people (`escalatingSeat`): a person's own account has nobody
 * to climb to (his answer 15 — a message leaves a personal account only by its holder), and a pair with no deputy has
 * nobody new. Those keep the one half-hour reminder (jobs `remindOwnerQuestions`) — which, for the seat that climbs,
 * the climb replaces: both claim the SAME column (`agent_drafts.owner_reminded_at`, once per draft, 0138:156), so the
 * reminder leaves that account alone or it would take the climb's place.
 *
 * WHAT waits for a person: a pending draft — a question to him, a reply held by a word rule, a price that waits for
 * his ✅, a card «o'zi yuborish» refused or he stopped. NOT a draft whose press is still counting down (`agent_auto_
 * verdicts` waiting on a card he has seen, or pressing): that one goes by itself, and a deputy's card would be one
 * more copy of a reply already on its way. An `editing` draft is a person at work — nobody climbs over him.
 *
 * WHEN: the clock runs only in working time (4 a: «the 15-minute clock does not run at night»; q1 a: Monday-Saturday
 * 09:00-19:00) — a card written at 18:55 climbs at 09:10, and nothing climbs while the clock is stopped (the sweep
 * outside working time does nothing at all). Sunday's cards wait for Monday.
 *
 * SINCE WHEN: the minutes are the CUSTOMER's (review ENG-2). Every line he adds is a new draft, and counted from each
 * draft's own writing they began again with it: he wrote at 10:00, 10:12 and 10:24, each time in front of a person who
 * did not answer, and the deputy heard of him at 10:40. So a card that waited for a person hands the start of the wait
 * to the one that takes its place (`policy.waitingSince`, drafts.ts), and `draftWaitStart` below reads it. A card a person
 * decided, a reply that went, and a card written because a person acted (his 💵, his ✍️ answer, his answer relayed)
 * begin a new one.
 *
 * The draft that takes an escalated draft's place INHERITS the climb inside `createDraft`'s transaction (drafts.ts):
 * the deputy keeps a chat he was brought into.
 *
 * A CASE card (stage 1b P2, case-card.ts — the AI's question to a person) climbs by the same rule on its own claim
 * (`agent_cases.escalated_at`), its clock started by its CARD (`escalateWaitingCases`).
 */

/** How many cards one sweep climbs at most — a backlog after a long weekend goes over a few minutes, not at once. */
export const ESCALATE_PER_SWEEP = 50;

/**
 * The suites' switch (`AGENT_ESCALATE=off`, set by vitest.config and the Playwright server's env — the
 * `AGENT_LIVENESS` precedent): the climb is a claim any sweep may take, judged on the real clock's working hours, so
 * every file that runs `agentSweep` beside a seat a test left with a pair would send its cards to the deputy by the
 * hour of the run. Off, nothing climbs AND the half-hour reminder covers the seat as it did before the climb existed
 * (`escalatingSeat` answers null) — off is the world without this module. The climb's own tests switch it on.
 */
export function escalateOn(): boolean {
  return process.env.AGENT_ESCALATE !== 'off';
}

/**
 * The account whose unanswered cards CLIMB — the AI seat, while it holds the agent and its pair has both people —
 * with its deputy; or null. ONE sentence for both of its readers: the climb below, and the half-hour reminder, which
 * leaves this account alone (module comment). On the pool: the sweep reads it outside every transaction (#714).
 */
export async function escalatingSeat(): Promise<{ seat: string; deputy: string } | null> {
  if (!escalateOn()) return null;
  const facts = await seatFacts();
  if (facts.seat === null) return null;
  const s = speakersOf(facts.seat, facts);
  return s.supervisor !== null && s.deputy !== null ? { seat: s.account, deputy: s.deputy } : null;
}

/** Since when the card's customer has waited for a person: the first card nobody answered, or this one's own writing. */
export const draftWaitStart = sql<Date>`coalesce((${agentDrafts.policy} ->> 'waitingSince')::timestamptz, ${agentDrafts.createdAt})`.mapWith(
  agentDrafts.createdAt,
);

/**
 * One sweep's climb: every card of the seat that has waited its working minutes, longest first. Returns how many
 * reached the deputy. Outside working time — or with nobody to climb to — nothing is read beyond the settings.
 */
export async function escalateWaitingDrafts(now: Date = new Date()): Promise<number> {
  const climbs = await escalatingSeat();
  if (!climbs) return 0;
  const wt = await readAgentWorkTime();
  if (!isWorkMoment(now, wt)) return 0;
  const minutes = await readAgentEscalateMinutes();
  // «O'zi yuborish»'s table one migration behind (0145) holds no countdown to step over.
  const autoReady = await agentAutoReady();
  const candidates = await db
    .select({ id: agentDrafts.id, since: draftWaitStart })
    .from(agentDrafts)
    .where(
      and(
        eq(agentDrafts.managerUserId, climbs.seat),
        eq(agentDrafts.status, 'pending'),
        isNull(agentDrafts.ownerRemindedAt),
        // Working minutes are never more than wall minutes: a wait shorter than the setting in wall time cannot have
        // reached it in working time — the cheap half; the working half is asked below.
        sql`${draftWaitStart} <= ${new Date(now.getTime() - minutes * 60_000).toISOString()}::timestamptz`,
        autoReady ? not(countingDownSql(sql`${agentDrafts}.id`, now)) : undefined,
      ),
    )
    .orderBy(asc(draftWaitStart))
    .limit(ESCALATE_PER_SWEEP);
  let escalated = 0;
  for (const c of candidates) {
    // Longest first, and working minutes never grow as a wait gets shorter: the first one too short ends the list.
    if (workMinutesBetween(c.since, now, wt) < minutes) break;
    try {
      if (await escalateDraft(c.id, climbs.deputy, now)) escalated += 1;
    } catch (err) {
      logger.warn({ err, draftId: c.id }, '[agent] card not escalated');
    }
  }
  return escalated;
}

/**
 * One sweep's climb of the seat's CASE cards (stage 1b P2): every open case whose card has waited its working minutes
 * with no answer, oldest card first — the draft cards' rule above, one table over. The clock starts at the CARD
 * (`carded_at`), never at the question: a card the sweep wrote late (`cardMissingCases`) waits its own minutes on the
 * supervisor's phone before the deputy is brought in. Returns how many climbed. One migration behind (0159), there
 * is no case to climb.
 */
export async function escalateWaitingCases(now: Date = new Date()): Promise<number> {
  const climbs = await escalatingSeat();
  if (!climbs) return 0;
  if (!(await agentEngineReady())) return 0;
  // A case that went to its topic's people climbs by its own routes (case-route-job.ts `climbWaitingRoutes`).
  const inbox = await agentInboxReady();
  const wt = await readAgentWorkTime();
  if (!isWorkMoment(now, wt)) return 0;
  const minutes = await readAgentEscalateMinutes();
  const candidates = await db
    .select({ id: agentCases.id, cardedAt: agentCases.cardedAt })
    .from(agentCases)
    .where(
      and(
        eq(agentCases.managerUserId, climbs.seat),
        eq(agentCases.status, 'open'),
        // A complaint has been the whole pair's from its first card, and calls by its own clock (stage 3a P5).
        ne(agentCases.kind, 'complaint'),
        isNull(agentCases.escalatedAt),
        // The wall-time half (working minutes never exceed wall minutes); a case with no card has none to climb.
        lte(agentCases.cardedAt, new Date(now.getTime() - minutes * 60_000)),
        inbox ? not(caseRoutedSql) : undefined,
      ),
    )
    .orderBy(asc(agentCases.cardedAt))
    .limit(ESCALATE_PER_SWEEP);
  let climbed = 0;
  for (const c of candidates) {
    // Oldest card first, so the first one too young ends the list.
    if (c.cardedAt === null || workMinutesBetween(c.cardedAt, now, wt) < minutes) break;
    try {
      if (await climbCaseCard(c.id, climbs.deputy, now)) climbed += 1;
    } catch (err) {
      logger.warn({ err, caseId: c.id }, '[agent] case card not escalated');
    }
  }
  return climbed;
}

/**
 * One card climbs: the deputy's copy drawn on the pool (`agentCardDrawer` — the copy every later redraw draws the
 * same way), then ONE short transaction that locks the draft, asks it is still pending and unclaimed AND that the
 * deputy is still the deputy, claims it (`owner_reminded_at`) and queues the copy — so two sweeps at once climb once,
 * and a press that landed in between climbs nothing. After the commit every copy is redrawn: the queued one takes
 * whatever moved between the draw and the lock, and the drain is woken. Its own copy carries no `silent`: it rings.
 *
 * A deputy who reaches nobody (no linked chat — the drain settles the row `muted`) still counts as climbed: the
 * claim is the fact that the card WENT to the deputy, and the next draft of the chat goes to both.
 */
async function escalateDraft(draftId: string, deputy: string, now: Date): Promise<boolean> {
  const drawer = await agentCardDrawer(draftId);
  if (!drawer) return false;
  const { draft, speakers } = drawer;
  if (draft.status !== 'pending' || draft.ownerRemindedAt !== null || speakers.deputy !== deputy) return false;
  const { text, ...extra } = drawer.draw(deputy, await cardSightFor(deputy), mayApprove(deputy, speakers), true);
  const queued = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ status: agentDrafts.status, ownerRemindedAt: agentDrafts.ownerRemindedAt, managerUserId: agentDrafts.managerUserId })
      .from(agentDrafts)
      .where(eq(agentDrafts.id, draftId))
      .for('update');
    if (!row || row.status !== 'pending' || row.ownerRemindedAt !== null) return null;
    if ((await seatSpeakers(row.managerUserId, tx)).deputy !== deputy) return null;
    // The claim alone — never `updated_at`: the draft did not change, it was shown to one more person.
    await tx.update(agentDrafts).set({ ownerRemindedAt: now }).where(eq(agentDrafts.id, draftId));
    return queueStaffTelegram(tx, { userIds: [deputy], type: 'AgentDraft', text, extra });
  });
  if (queued === null) return false;
  if (queued === 0) logger.warn({ draftId }, '[agent] escalated card queued for nobody');
  await refreshAgentCard(draftId).catch((err: unknown) => logger.warn({ err, draftId }, '[agent] escalated card not redrawn'));
  await kickTelegramDrain();
  return true;
}
