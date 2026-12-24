import { asc, eq, inArray } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentDesignations, users } from '../../platform/db/schema';
import { reachOf } from '../../platform/notifications/staff';
import type { AgentWorkTime } from '../../platform/settings/service';
import { canLogInSql } from '../../platform/users/login';
import { agentToliq1aReady } from './config';
import { AGENT_TOPIC_KEYS, isAgentTopic, topicSpec, type AgentTopic } from './designations';
import { peopleFor, topicPeople } from './routing';
import { openRouteCounts } from './routes';

/**
 * Stage 3a §4.6: can the people chosen on «Kim javob beradi» really be asked? `designatedRows` answers the ROUTING's
 * question and drops whoever cannot log in; a screen that dropped them too would show an empty topic to the person who
 * filled it. So the stored rows are read here raw, each with what stands between a card and that person, and with how
 * many questions he holds already.
 */

export interface DesignatedPerson {
  id: string;
  name: string;
  /** He has left, or never signs in: the routing passes him over in silence. */
  noLogin: boolean;
  /** No linked staff chat: a card to him is a card nobody reads. */
  noChat: boolean;
  /** Open questions he holds a place in, of every topic. */
  open: number;
}

/** The four blocks of the page (§4.6). By HOW a topic travels, so a topic added later finds its block by itself. */
export const TOPIC_GROUPS = ['pair', 'question', 'handover', 'signal'] as const;
export type TopicGroup = (typeof TOPIC_GROUPS)[number];

export function topicGroup(topic: AgentTopic): TopicGroup {
  const spec = topicSpec(topic);
  if (spec.route === 'pair') return 'pair';
  if (spec.route === 'signal') return 'signal';
  return spec.mode === 'handover' ? 'handover' : 'question';
}

/** The topics the switch «Mavzuning o‘z xodimlariga» sends to colleagues. */
export function isAskTopic(topic: AgentTopic): boolean {
  const group = topicGroup(topic);
  return group === 'question' || group === 'handover';
}

export async function designatedPeople(): Promise<Map<AgentTopic, DesignatedPerson[]>> {
  const out = new Map<AgentTopic, DesignatedPerson[]>(AGENT_TOPIC_KEYS.map((t) => [t, []]));
  if (!(await agentToliq1aReady())) return out;
  const rows = await db
    .select({ topic: agentDesignations.topic, id: users.id, name: users.fullName, live: canLogInSql() })
    .from(agentDesignations)
    .innerJoin(users, eq(users.id, agentDesignations.userId))
    .where(inArray(agentDesignations.topic, AGENT_TOPIC_KEYS))
    .orderBy(asc(agentDesignations.rank), asc(users.fullName), asc(users.id));
  const ids = [...new Set(rows.map((r) => r.id))];
  const [reach, open] = await Promise.all([reachOf(ids, 'AgentCase'), openRouteCounts(ids, db)]);
  for (const r of rows) {
    if (!isAgentTopic(r.topic)) continue;
    out.get(r.topic)!.push({ id: r.id, name: r.name, noLogin: r.live !== true, noChat: reach.get(r.id) === 'no_chat', open: open.get(r.id) ?? 0 });
  }
  return out;
}

export const canBeAsked = (p: Pick<DesignatedPerson, 'noLogin' | 'noChat'>): boolean => !p.noLogin && !p.noChat;

/**
 * Question topics whose chosen people ALL cannot be reached. Such a topic looks answered on the page and is not: every
 * one of its questions would go to the pair as if nobody had been chosen. An EMPTY topic is not here — «nobody chosen»
 * is a choice, and the page says who hears it instead.
 */
export function unreachableTopics(people: ReadonlyMap<AgentTopic, readonly DesignatedPerson[]>): AgentTopic[] {
  return AGENT_TOPIC_KEYS.filter((topic) => {
    const chosen = people.get(topic) ?? [];
    return isAskTopic(topic) && chosen.length > 0 && !chosen.some(canBeAsked);
  });
}

/** Whom a question of this topic would be put to this minute — the routing's own `peopleFor`, never a restatement. */
export interface NowAsked {
  /** `rota` — ONE of the names, the least loaded. `pair` — the head and the deputy. */
  who: 'people' | 'rota' | 'pair';
  userIds: string[];
  /** People are chosen, and every one is unreachable or full: the question goes past them to the pair. */
  skipped: boolean;
}

export async function askedNow(topic: AgentTopic, clock: { cap: number; work: AgentWorkTime; now: Date }): Promise<NowAsked> {
  const pick = peopleFor({
    route: topicSpec(topic).route,
    people: await topicPeople(topic),
    calcAssignee: null,
    pair: [],
    // Which warehouse is asked depends on the customer's cargo; the page names everybody it could be.
    nearOnly: false,
    ...clock,
  });
  return pick.ok
    ? { who: pick.rota ? 'rota' : 'people', userIds: pick.userIds, skipped: false }
    : { who: 'pair', userIds: [], skipped: pick.why === 'all_skipped' };
}
