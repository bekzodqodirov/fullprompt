import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCases, tgMessages } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { burstTexts } from './auto-send';
import type { ActChat } from './acts';
import { COMPLAINT_DEDUPE_KEY, openCase, questionDedupeKey, type OpenCaseOutcome } from './cases';
import { colleagueOf } from './colleague-client';
import { chatIdentity } from './context';
import type { AgentTopic } from './designations';
import { closeColleagueRoutes, openRoutes } from './routes';
import { nextCaseAssigneeInTx, routeFacts, routePlan, topicOfLabel, type RouteLabel, type RoutePlan } from './routing';

/**
 * A question of the machine's becomes a CASE (stage 3a P1): whom it goes to is judged first, on the pool (`routeFacts` →
 * the pure `routePlan`), and then the case and its people's places are written in ONE transaction — a case without its
 * places would be read by 1b's sweep as the pair's own and rung to them. Nobody is called here: the card is the run's to
 * write beside its reply (`run.ts afterQuestions` → `case-route-job.ts`), or the minute's sweep's.
 *
 * With the routing off (`agent_routing = 'pair'`, as shipped) or 0165 not there, the plan is «the pair» with the topic
 * `supervisor` — the very row 1b wrote.
 */

export type AskedCase = OpenCaseOutcome | { ok: false; refusal: 'identity' };

export interface AskedQuestion {
  question: string;
  label: RouteLabel;
  /** The customer's messages the question cites — a complaint is looked for in them too (judged L3). */
  citedMessageIds: readonly string[];
}

export async function openAskedCase(chat: ActChat, asked: AskedQuestion, now: Date = new Date()): Promise<AskedCase> {
  const plan = await planFor(chat, asked, now);
  if (plan.kind === 'refused') return { ok: false, refusal: 'identity' };
  const complaint = plan.kind === 'pair' && plan.caseKind === 'complaint';
  const row = {
    managerUserId: chat.managerUserId,
    peerId: chat.peerId,
    clientId: chat.clientId,
    leadId: chat.leadId,
    kind: complaint ? ('complaint' as const) : ('question' as const),
    topic: plan.topic,
    question: asked.question,
    anchorTgMessageId: chat.anchorTgMessageId,
    burstSeenAt: chat.burstSeenAt,
    runId: chat.runId,
    dedupeKey: complaint ? COMPLAINT_DEDUPE_KEY : questionDedupeKey(asked.question),
  };
  if (plan.kind === 'pair' && !complaint) {
    const opened = await openCase(row);
    if (opened.ok && opened.created && plan.allSkipped) await tellUnreachable(chat, plan.topic, now);
    return opened;
  }
  const out = await db.transaction(async (tx) => {
    const opened = await openCase(row, tx);
    if (!opened.ok || !opened.created) return { opened, handed: [] as string[] };
    if (plan.kind === 'routes') {
      const picked = plan.rota ? await nextCaseAssigneeInTx(tx, plan.rota) : null;
      await openRoutes(opened.caseId, picked ? plan.first.filter((r) => r.userId === picked) : plan.rota ? plan.first.slice(0, 1) : plan.first, tx);
      return { opened, handed: [] as string[] };
    }
    return { opened, handed: await handOpenQuestionsToPair(chat, now, tx) };
  });
  // Their colleagues' cards say so and the pair gets the questions now, not at the sweep's next minute.
  if (out.handed.length > 0) {
    const { climbRoutedCase } = await import('./case-route-job');
    for (const id of out.handed) await climbRoutedCase(id, now).catch((err: unknown) => logger.warn({ err, caseId: id }, '[agent] question not handed to the pair'));
  }
  return out.opened;
}

async function planFor(chat: ActChat, asked: AskedQuestion, now: Date): Promise<RoutePlan> {
  const [identity, burst, cited] = await Promise.all([
    chatIdentity(chat.managerUserId, chat.peerId),
    burstTexts(chat),
    asked.citedMessageIds.length === 0
      ? Promise.resolve([])
      : db.select({ body: tgMessages.body }).from(tgMessages).where(inArray(tgMessages.id, [...asked.citedMessageIds])),
  ]);
  return routePlan(
    await routeFacts(
      {
        managerUserId: chat.managerUserId,
        peerId: chat.peerId,
        topic: topicOfLabel(asked.label),
        question: asked.question,
        burst: [...burst.map((b) => b.body), ...cited.map((c) => c.body)],
        complaint: asked.label === 'complaint',
        identity,
        colleagueUserId: await colleagueOf(identity, chat.managerUserId),
      },
      now,
    ),
  );
}

/**
 * An angry customer is spoken to by the head alone (his 21 a): the questions of this chat that stand with colleagues
 * leave them in the same transaction the complaint is written in (judged L3). Returns those cases, for the climb.
 */
export async function handOpenQuestionsToPair(
  chat: Pick<ActChat, 'managerUserId' | 'peerId'>,
  now: Date,
  tx: Parameters<typeof closeColleagueRoutes>[2],
): Promise<string[]> {
  const rows = await tx
    .select({ id: agentCases.id })
    .from(agentCases)
    .where(
      and(
        eq(agentCases.managerUserId, chat.managerUserId),
        eq(agentCases.peerId, chat.peerId),
        eq(agentCases.status, 'open'),
        eq(agentCases.kind, 'question'),
        sql`EXISTS (SELECT 1 FROM agent_case_routes cr
                     WHERE cr.case_id = ${agentCases}.id AND cr.closed_at IS NULL AND cr.step IN ('first', 'seller'))`,
      ),
    )
    .orderBy(asc(agentCases.id))
    .for('update');
  const ids = rows.map((r) => r.id);
  await closeColleagueRoutes(ids, now, tx);
  return ids;
}

/** «{mavzu}: belgilangan hodimga xabar yetmayapti» — to the pair, once a topic a Tashkent day. Never throws. */
export async function tellUnreachable(chat: Pick<ActChat, 'managerUserId' | 'peerId' | 'clientId' | 'leadId'>, topic: AgentTopic, now: Date): Promise<void> {
  try {
    const { sendSignal } = await import('./signals');
    const { tashkentDay } = await import('../../platform/time/tashkent');
    const { TOPIC_WORDS } = await import('./case-card');
    await sendSignal(
      {
        topic: 'supervisor',
        managerUserId: chat.managerUserId,
        peerId: chat.peerId,
        leadId: chat.leadId,
        clientId: chat.clientId,
        facts: { kind: 'route_unreachable', topic },
        dedupeKey: `route_unreachable:${topic}:${tashkentDay(now)}`,
      },
      () =>
        `⚠️ AI sotuvchi · ${TOPIC_WORDS[topic]}\nBelgilangan hodimga xabar yetmayapti (Telegram ulanmagan yoki ochiq savollari ko‘p) — savollar sizga kelyapti.\n` +
        '«Kim javob beradi» sahifasida hodimni tekshiring.',
    );
  } catch (err) {
    logger.warn({ err, topic }, '[agent] unreachable colleague not told of');
  }
}
