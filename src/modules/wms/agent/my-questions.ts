import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCaseRoutes, agentCases } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { colleagueEndFor, colleagueText, readCaseFacts, type ColleagueEnd } from './case-card';
import type { CaseStatus } from './cases';
import { lastFourOfCards } from './colleague';
import { agentInboxReady } from './config';
import { topicSpec, type AgentTopic } from './designations';
import { openCalcOf } from './routing';
import { cardSightFor } from './speakers';

/** Answered and passed questions kept under the fold. */
export const MY_CLOSED_SHOWN = 20;

/** Why a question is no longer his, as the page words it (`aiSavollar.end`). */
export type MyQuestionEnd = Exclude<ColleagueEnd, null>['why'];

export interface MyOpenQuestion {
  caseId: string;
  topic: AgentTopic;
  askedAt: Date;
  label: string;
  question: string;
  lines: string[];
  calcId: string | null;
  /** The topic takes a card number and nothing else. */
  verbatim: boolean;
}

export interface MyClosedQuestion {
  caseId: string;
  topic: AgentTopic;
  askedAt: Date;
  end: MyQuestionEnd;
  /** Null once the question went on without him: he keeps the topic and the day, never what it said (judged L20). */
  question: string | null;
  /** His own words — a colleague's answer is only named, never read here. */
  myAnswer: string | null;
  answeredBy: string | null;
}

const waiting = sql<boolean>`(${agentCaseRoutes}.closed_at IS NULL AND ${agentCases}.status = 'open')`;

/** For «Bugun»: how many wait on him — zero, never a failed morning screen, when this cannot be read. */
export async function myOpenQuestionCount(viewerId: string): Promise<number> {
  try {
    if (!(await agentInboxReady())) return 0;
    const [r] = await db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(agentCaseRoutes)
      .innerJoin(agentCases, eq(agentCases.id, agentCaseRoutes.caseId))
      .where(and(eq(agentCaseRoutes.userId, viewerId.toLowerCase()), isNotNull(agentCaseRoutes.notifiedAt), waiting));
    return r?.n ?? 0;
  } catch (err) {
    logger.error({ err }, '[agent] open questions not counted');
    return 0;
  }
}

/**
 * «AI savollari» — the questions THIS person was asked (stage 3a P2, plan §4.6), whoever he is. The rows are his by
 * `user_id` in the statement itself, and what each says goes through the one rendering his Telegram card has
 * (`colleagueText` at the sight he has TODAY): a page wider than the card would be the way round it.
 */
export async function myQuestions(viewerId: string): Promise<{ open: MyOpenQuestion[]; closed: MyClosedQuestion[] }> {
  if (!(await agentInboxReady())) return { open: [], closed: [] };
  const me = viewerId.toLowerCase();
  // Told means asked: a question waiting for the working day is not on his page before his phone rings.
  const mine = and(eq(agentCaseRoutes.userId, me), isNotNull(agentCaseRoutes.notifiedAt));
  const sight = await cardSightFor(me);

  const openRows = await db
    .select({ caseId: agentCases.id, step: agentCaseRoutes.step })
    .from(agentCaseRoutes)
    .innerJoin(agentCases, eq(agentCases.id, agentCaseRoutes.caseId))
    .where(and(mine, waiting))
    .orderBy(agentCases.askedAt, agentCases.id);
  const open: MyOpenQuestion[] = [];
  // One after another: a person holds a handful (`agent_case_open_cap`), and the pool is every page's.
  for (const r of openRows) {
    const facts = await readCaseFacts(r.caseId);
    if (!facts || facts.status !== 'open') continue;
    const calc = facts.topic === 'customs' ? await openCalcOf(facts.managerUserId, facts.peerId) : null;
    open.push({
      caseId: facts.caseId,
      topic: facts.topic,
      askedAt: facts.askedAt,
      ...colleagueText(facts, sight, r.step === 'seller' ? 'seller' : 'colleague'),
      calcId: calc?.id ?? null,
      verbatim: topicSpec(facts.topic).mode === 'verbatim',
    });
  }

  const closedRows = await db
    .select({
      caseId: agentCases.id,
      topic: agentCases.topic,
      status: agentCases.status,
      askedAt: agentCases.askedAt,
      question: agentCases.question,
      answer: agentCases.answer,
      answeredBy: agentCases.answeredBy,
      answeredName: sql<string | null>`(SELECT u.full_name FROM users u WHERE u.id = ${agentCases}.answered_by)`,
      step: agentCaseRoutes.step,
      releasedAt: agentCaseRoutes.releasedAt,
    })
    .from(agentCaseRoutes)
    .innerJoin(agentCases, eq(agentCases.id, agentCaseRoutes.caseId))
    .where(and(mine, sql`NOT ${waiting}`))
    .orderBy(desc(agentCases.askedAt), desc(agentCases.id))
    .limit(MY_CLOSED_SHOWN);
  const closed = closedRows.map((r): MyClosedQuestion => {
    const topic = r.topic as AgentTopic;
    const end = colleagueEndFor(me, {
      status: r.status as CaseStatus,
      story: null,
      answeredBy: r.answeredBy ? { userId: r.answeredBy, name: r.answeredName } : null,
      routes: [{ userId: me, name: null, step: r.step as 'first', open: false, answered: false, notifiedAt: null, task: false, released: r.releasedAt !== null }],
    });
    const why = end?.why ?? 'moved';
    const role = r.step === 'seller' ? 'seller' : 'colleague';
    const gone = why === 'released' || why === 'moved';
    return {
      caseId: r.caseId,
      topic,
      askedAt: r.askedAt,
      end: why,
      question: gone ? null : lastFourOfCards(colleagueText({ question: r.question, quotes: [], label: '', topic }, sight, role).question),
      myAnswer: why === 'mine' && r.answer !== null ? lastFourOfCards(r.answer) : null,
      answeredBy: why === 'other' ? r.answeredName : null,
    };
  });
  return { open, closed };
}
