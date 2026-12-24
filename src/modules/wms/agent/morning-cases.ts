import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { readAgentRouting, readAgentWorkTime, type AgentWorkTime } from '../../platform/settings/service';
import { TOPIC_WORDS } from './case-card';
import { agentInboxReady } from './config';
import { canBeAsked, designatedPeople, isAskTopic } from './designation-reach';
import { AGENT_TOPIC_KEYS, isAgentTopic, topicRowsOnly, topicSpec, type AgentTopic } from './designations';
import { inboxCounts, inboxFor } from './inbox';
import { workMinutesBetween } from './work-clock';

/**
 * The morning line's half about PEOPLE (stage 3a §4.6): what the AI asked of colleagues yesterday, how it was answered,
 * who is being waited for now, and which chosen person no card can reach. Counts, topics and STAFF names only — a
 * customer's words, name or figures are in none of it, so it needs no sight of its own (judged L19 is about text).
 *
 * With questions still going to the pair and nothing handed over, every number here is zero and the line reads exactly
 * as it did in 1b.
 */
export interface MorningCases {
  /** Questions put to a colleague yesterday (hand-overs apart), one per question however many people were asked. */
  asked: number;
  /** …that a colleague answered himself. */
  answered: number;
  /** The middle answer's WORKING minutes, card to answer; null when nobody answered. */
  minutes: number | null;
  /** …that went on to the pair because nobody answered in time. */
  climbed: number;
  /** …that ran out unanswered altogether. */
  expired: number;
  /** Chats handed to a person yesterday (call back, collect the cargo, buy something). */
  handovers: number;
  /** Waiting for a colleague this morning, and the longest of them. */
  waiting: { n: number; oldest: { topic: string; who: string; minutes: number } | null };
  /** Complaints nobody closed. */
  complaints: number;
  /** People chosen on «Kim javob beradi» whom no card reaches, while their topic is one the AI writes to. */
  unreachable: { topic: AgentTopic; name: string; why: 'no_login' | 'no_chat' }[];
}

export interface AskedRow {
  topic: string;
  status: string;
  /** The first colleague's card and answer; null when no colleague answered. */
  from: Date | null;
  answeredAt: Date | null;
  climbed: boolean;
}

const isHandover = (topic: string) => isAgentTopic(topic) && topicSpec(topic).mode === 'handover';

/** Pure: yesterday's questions, counted. A question answered after it had climbed is counted both times — both happened. */
export function askedCounts(
  rows: readonly AskedRow[],
  wt: AgentWorkTime,
): Pick<MorningCases, 'asked' | 'answered' | 'minutes' | 'climbed' | 'expired' | 'handovers'> {
  const questions = rows.filter((r) => !isHandover(r.topic));
  const answered = questions.filter((r) => r.answeredAt !== null);
  const took = answered
    .filter((r) => r.from !== null)
    .map((r) => workMinutesBetween(r.from!, r.answeredAt!, wt))
    .sort((a, b) => a - b);
  return {
    asked: questions.length,
    answered: answered.length,
    // The middle one: a single question left over the weekend would otherwise be «the average».
    minutes: took.length > 0 ? took[Math.floor((took.length - 1) / 2)]! : null,
    climbed: questions.filter((r) => r.climbed).length,
    expired: questions.filter((r) => r.status === 'expired' && r.answeredAt === null).length,
    handovers: rows.length - questions.length,
  };
}

export async function morningCases(holderId: string, span: { from: Date; to: Date }, now: Date): Promise<MorningCases | null> {
  if (!(await agentInboxReady())) return null;
  const [work, routing] = await Promise.all([readAgentWorkTime(), readAgentRouting()]);
  const raw = await db.execute<{ topic: string; status: string; from_ms: number | null; answered_ms: number | null; climbed: boolean }>(sql`
    SELECT c.topic, c.status,
           (extract(epoch FROM a.shown_at) * 1000)::float8 AS from_ms,
           (extract(epoch FROM a.answered_at) * 1000)::float8 AS answered_ms,
           EXISTS (SELECT 1 FROM agent_case_routes k WHERE k.case_id = c.id AND k.step = 'climb') AS climbed
      FROM agent_cases c
      LEFT JOIN LATERAL (
        SELECT coalesce(r.notified_at, r.notify_after) AS shown_at, r.answered_at FROM agent_case_routes r
         WHERE r.case_id = c.id AND r.step <> 'climb' AND r.answered_at IS NOT NULL
         ORDER BY r.answered_at LIMIT 1) a ON true
     WHERE c.manager_user_id = ${holderId}::uuid AND c.kind <> 'complaint'
       AND c.asked_at >= ${span.from.toISOString()}::timestamptz AND c.asked_at < ${span.to.toISOString()}::timestamptz
       AND EXISTS (SELECT 1 FROM agent_case_routes r WHERE r.case_id = c.id AND r.step <> 'climb')`);
  const at = (ms: number | null) => (ms === null ? null : new Date(Number(ms)));
  const counts = askedCounts(
    raw.map((r) => ({ topic: r.topic, status: r.status, from: at(r.from_ms), answeredAt: at(r.answered_ms), climbed: r.climbed === true })),
    work,
  );
  // What waits now is the inbox's own answer (#513): the account's whole box, as its holder reads it.
  const account = { id: holderId };
  const [open, box] = await Promise.all([inboxFor(account, { kind: 'savol' }, now), inboxCounts(account, now)]);
  const withPeople = open.filter((r) => r.waitsOn.length > 0 && routedToColleague(r.topic));
  const oldest = withPeople.reduce<(typeof withPeople)[number] | null>((m, r) => (m === null || r.since < m.since ? r : m), null);
  const people = await designatedPeople();
  const unreachable: MorningCases['unreachable'] = [];
  for (const topic of AGENT_TOPIC_KEYS) {
    // Under «juftlikka» nobody writes to the ask topics' people, so their missing Telegram is no news yet.
    if (topicRowsOnly(topic) || (isAskTopic(topic) && routing !== 'topics')) continue;
    for (const p of people.get(topic) ?? []) {
      if (!canBeAsked(p)) unreachable.push({ topic, name: p.name, why: p.noLogin ? 'no_login' : 'no_chat' });
    }
  }
  return {
    ...counts,
    waiting: {
      n: withPeople.length,
      oldest: oldest ? { topic: oldest.topic ?? '', who: oldest.waitsOn[0]!, minutes: oldest.minutes } : null,
    },
    complaints: box.shikoyat,
    unreachable,
  };
}

/** The pair's own questions are «Ochiq savollar» already; this line is about the colleagues'. */
const routedToColleague = (topic: string | null) => topic !== null && isAgentTopic(topic) && isAskTopic(topic);

const topicWord = (topic: string) => (isAgentTopic(topic) ? TOPIC_WORDS[topic] : 'savol');

/** Something happened between the AI and the staff yesterday — a morning worth a line even when no reply was written. */
export function casesHappened(c: MorningCases | null): boolean {
  return c !== null && (c.asked > 0 || c.handovers > 0);
}

/** «45 daqiqa», «3 soat» — a wait is read at a glance, never as 187 minutes. */
export function waitWords(minutes: number): string {
  return minutes < 90 ? `${Math.max(1, minutes)} daqiqa` : `${Math.round(minutes / 60)} soat`;
}

/** The lines, pure. Every one appears only when it has something to say. */
export function morningCaseLines(c: MorningCases | null): string[] {
  if (c === null) return [];
  const lines: string[] = [];
  if (c.asked > 0) {
    const parts = [`${c.answered} tasiga javob keldi${c.minutes !== null ? ` (odatda ${waitWords(c.minutes)}da)` : ''}`];
    if (c.climbed > 0) parts.push(`${c.climbed} tasi rahbarga chiqdi`);
    if (c.expired > 0) parts.push(`${c.expired} tasi javobsiz qoldi`);
    lines.push(`Hamkasblarga ${c.asked} savol: ${parts.join(', ')}.`);
  }
  if (c.handovers > 0) lines.push(`Xodimga topshirilgan mijozlar: ${c.handovers}.`);
  if (c.waiting.n > 0) {
    const o = c.waiting.oldest;
    lines.push(`Hozir hamkasb javobi kutilmoqda: ${c.waiting.n}${o ? ` (eng eskisi — ${topicWord(o.topic)}, ${o.who}, ${waitWords(o.minutes)})` : ''}.`);
  }
  if (c.complaints > 0) lines.push(`Yopilmagan shikoyat: ${c.complaints}.`);
  if (c.unreachable.length > 0) {
    const said = c.unreachable.slice(0, 3).map((u) => `${topicWord(u.topic)} — ${u.name} (${u.why === 'no_login' ? 'tizimga kira olmaydi' : 'Telegram ulanmagan'})`);
    const more = c.unreachable.length - said.length;
    lines.push(`⚠️ Xabar yetib bormaydi: ${said.join('; ')}${more > 0 ? ` va yana ${more} kishi` : ''}.`);
  }
  return lines;
}
