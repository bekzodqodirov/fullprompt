import { asc, inArray } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { users } from '../../platform/db/schema';
import { reachOf } from '../../platform/notifications/staff';
import {
  formatWorkTime,
  readAgentEscalateMinutes,
  readAgentWorkTime,
  readAgentRouting,
  readAgentCaseOpenCap,
  readAgentComplaintRemindMinutes,
  readAgentTakeoverAsk,
  readAgentSellerPriceDays,
  type AgentRouting,
} from '../../platform/settings/service';
import { canLogInSql } from '../../platform/users/login';
import { mayTuneAuto } from './auto-send';
import { readBigCargoSettings, type BigCargoSettings } from './big-cargo';
import { agentInboxReady, agentToliq1aReady, mayGovernAgent, type AgentConfig } from './config';
import { AGENT_TOPIC_KEYS, DESIGNATION_MAX, designation, topicRowsOnly, type AgentTopic, type DesignationSource } from './designations';
import { askedNow, designatedPeople, isAskTopic, topicGroup, unreachableTopics, type NowAsked, type TopicGroup } from './designation-reach';
import { readLivenessMinutes } from './liveness';
import { agentPageReaders } from './signals';
import { seatSpeakers } from './speakers';

/**
 * What «Kim javob beradi» draws (stage 1a §3.2, §4.5): per topic, the people STORED for it (`designatedRows` — what
 * the table holds, so an empty topic can say «belgilanmagan»), each with what the bot can do for them today (`reachOf`
 * — a designated person with no linked staff chat is the silent failure this table exists to end) and whether the AI
 * page opens for them (J17: the deputy is told counts, never sent to a door that bounces); an empty topic says who
 * hears it NOW, by name and by where the answer came from (`designation`, J18). The holder's own Telegram (J28): the
 * cards go there, and a holder nobody reads leaves every price waiting.
 */

export interface KimgaPerson {
  id: string;
  name: string;
  /** Left, or never signs in — nothing of the AI's reaches this person at all (`designation-reach.ts`). */
  noLogin: boolean;
  /** No linked staff chat — the bot cannot reach this person. */
  unreachable: boolean;
  /** The AI page does not open for this person (`mayRunAgent`). */
  noPage: boolean;
  /** Open questions of the AI's this person holds. */
  open: number;
}

export interface KimgaTopic {
  topic: AgentTopic;
  group: TopicGroup;
  stored: KimgaPerson[];
  /** Who is told now when nobody is stored, and from where — null when the topic has its own people. */
  fallback: { names: string[]; source: DesignationSource } | null;
  /** Whom a question goes to this minute (`askedNow`, the routing's own choice) — null for a topic nobody is asked. */
  now: { who: NowAsked['who']; names: string[]; skipped: boolean } | null;
}

export interface KimgaPanel {
  ready: boolean;
  topics: KimgaTopic[];
  /** Colleagues who can log in, by name — the picker's list. */
  candidates: { id: string; name: string }[];
  /** Who may change the lists and the big-cargo line (`mayGovernAgent`). */
  editable: boolean;
  /** The AI account's own Telegram: true = linked, false = not, null = no account named. */
  holderReachable: boolean | null;
  bigCargo: BigCargoSettings;
  livenessMinutes: number;
  /** Stage 1b: minutes of working time before the deputy also gets a card (`agent_escalate_minutes`). */
  escalateMinutes: number;
  /** Stage 1b: the colleagues' working time in its stored shapes («09:00-19:00», «1-6») — what the boxes start from. */
  workTime: { hours: string; days: string };
  /** Stage 3a: who the AI's questions go to and the clocks around it (`signal-settings.ts` `setAskSettings`). */
  ask: { routing: AgentRouting; openCap: number; complaintRemind: number; takeoverAsk: boolean; sellerPriceDays: number };
  /** The head and the deputy by name — where every unanswered question ends. */
  pairNames: string[];
  /** People are chosen for these and none of them can be reached: the switch «topics» is refused while one stands. */
  blocked: AgentTopic[];
  /** Who may change the alarm's minutes, the deputy's minutes and the working time — the layer's tuning door (`mayTuneAuto`). */
  tuneEditable: boolean;
  max: number;
}

async function namesOf(ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: users.fullName }).from(users).where(inArray(users.id, [...ids]));
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function kimgaPanel(viewer: { id: string; roles: readonly string[] }, config: Pick<AgentConfig, 'ownerUserId'> | null): Promise<KimgaPanel> {
  const [bigCargo, livenessMinutes, escalateMinutes, workTime, routing, openCap, complaintRemind, takeoverAsk, sellerPriceDays] = await Promise.all([
    readBigCargoSettings(),
    readLivenessMinutes(),
    readAgentEscalateMinutes(),
    readAgentWorkTime(),
    readAgentRouting(),
    readAgentCaseOpenCap(),
    readAgentComplaintRemindMinutes(),
    readAgentTakeoverAsk(),
    readAgentSellerPriceDays(),
  ]);
  const base = {
    candidates: [] as { id: string; name: string }[],
    editable: mayGovernAgent(viewer),
    holderReachable: null as boolean | null,
    bigCargo,
    livenessMinutes,
    escalateMinutes,
    workTime: formatWorkTime(workTime),
    ask: { routing, openCap, complaintRemind, takeoverAsk, sellerPriceDays },
    tuneEditable: mayTuneAuto(viewer, config?.ownerUserId ?? null),
    pairNames: [] as string[],
    blocked: [] as AgentTopic[],
    max: DESIGNATION_MAX,
  };
  if (!(await agentToliq1aReady())) return { ready: false, topics: [], ...base };
  const people = await designatedPeople();
  // «Nobody is stored» is asked of those who can log in, as the routing asks it: a topic holding only leavers falls back.
  const stored = new Map<AgentTopic, string[]>(
    AGENT_TOPIC_KEYS.map((topic) => [topic, people.get(topic)!.filter((p) => !p.noLogin).map((p) => p.id)]),
  );
  const fallbacks = new Map<AgentTopic, { userIds: string[]; source: DesignationSource }>();
  for (const topic of AGENT_TOPIC_KEYS) if (stored.get(topic)!.length === 0 && !topicRowsOnly(topic)) fallbacks.set(topic, await designation(topic));
  const byTopic = (await agentInboxReady()) && routing === 'topics';
  const now = new Date();
  const asked = new Map<AgentTopic, NowAsked>();
  for (const topic of AGENT_TOPIC_KEYS) {
    if (!isAskTopic(topic)) continue;
    asked.set(topic, byTopic ? await askedNow(topic, { cap: openCap, work: workTime, now }) : { who: 'pair', userIds: [], skipped: false });
  }
  const speakers = config?.ownerUserId ? await seatSpeakers(config.ownerUserId) : null;
  const pair = speakers?.supervisor ? [speakers.supervisor, ...(speakers.deputy ? [speakers.deputy] : [])] : speakers ? [speakers.account] : [];
  const everybody = [...new Set([...[...stored.values()].flat(), ...[...fallbacks.values()].flatMap((f) => f.userIds), ...[...asked.values()].flatMap((a) => a.userIds), ...pair])];
  const holderId = config?.ownerUserId ?? null;
  const [names, readers, candidates, holderReach] = await Promise.all([
    namesOf(everybody),
    agentPageReaders([...new Set([...stored.values()].flat())], config),
    db.select({ id: users.id, name: users.fullName }).from(users).where(canLogInSql()).orderBy(asc(users.fullName), asc(users.id)),
    holderId ? reachOf([holderId], 'AgentDraft') : Promise.resolve(null),
  ]);
  const topics = AGENT_TOPIC_KEYS.map((topic): KimgaTopic => {
    const fb = fallbacks.get(topic);
    const ask = asked.get(topic);
    return {
      topic,
      group: topicGroup(topic),
      stored: people.get(topic)!.map((p) => ({
        id: p.id,
        name: p.name,
        noLogin: p.noLogin,
        // One sentence per person: whoever cannot log in has no chat either, and that is not what is wrong with him.
        unreachable: p.noChat && !p.noLogin,
        noPage: !p.noLogin && !readers.has(p.id),
        open: p.open,
      })),
      fallback: fb ? { names: fb.userIds.map((id) => names.get(id) ?? '—'), source: fb.source } : null,
      now: ask ? { who: ask.who, names: ask.userIds.map((id) => names.get(id) ?? '—'), skipped: ask.skipped } : null,
    };
  });
  return {
    ready: true,
    topics,
    ...base,
    candidates,
    pairNames: pair.map((id) => names.get(id) ?? '—'),
    blocked: unreachableTopics(people),
    holderReachable: holderReach && holderId ? holderReach.get(holderId) !== 'no_chat' : null,
  };
}
