import { and, eq } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { agentChatRoads } from '@/modules/platform/db/schema';
import type { BlockRoad } from './blocks';
import { airMentionIn, CLAUSE, roadChoiceIn, statementsOf } from './numbers';

/**
 * Which road this chat's cargo takes (stage 3b, second part): a FACT the customer typed, not a guess from the words
 * around it. `run.ts chatRoadOf` still decides everything the old rules decide; this row decides one thing only —
 * whether the China address may be written as a ready text without asking first.
 *
 * The only writer of `agent_chat_roads`. «Confirmed» comes from the customer's own line and from nothing else: not from
 * a price we quoted, not from the model.
 */

export type RoadStatus = 'unknown' | 'asked' | 'confirmed';

export interface RoadState {
  road: BlockRoad | null;
  status: RoadStatus;
  askedAt: Date | null;
  confirmedTgMessageId: bigint | null;
  confirmedAt: Date | null;
  /** The newest line that spoke of the flight after a truck was confirmed: the answer has to be given again. */
  airSpokenTgMessageId: bigint | null;
}

export const NO_ROAD: RoadState = {
  road: null,
  status: 'unknown',
  askedAt: null,
  confirmedTgMessageId: null,
  confirmedAt: null,
  airSpokenTgMessageId: null,
};

/** One line of the customer's, oldest first. */
export interface RoadLine {
  tgMessageId: bigint;
  text: string;
  at: Date;
}

/**
 * A bare answer to our own question «avto yoki avia?», in words `roadChoiceIn` does not take for a choice on their own
 * («авто», «truck»). Read ONLY as a whole line and only once we asked: anywhere else «авто» is as often the goods.
 */
const BARE_TRUCK = /^(?:avto(?:mobil)?|авто(?:мобил[ьи]?)?|truck|by truck|(?:on )?the truck|汽车|卡车|汽运|کامیون|زمینی|با کامیون)[.! ]*$/iu;
const BARE_AIR = /^(?:avia|авиа|самол[её]т(?:ом)?|samolyot(?:da)?|самолёт|air|plane|by plane|飞机|空运|هوایی)[.! ]*$/iu;

/** What one line says about the road. A question chooses no truck («avto bormi?»); one about the flight still speaks of it. */
export function roadSaidIn(text: string, asked: boolean): 'road' | 'air' | 'both' | 'air_spoken' | null {
  const line = text.trim();
  if (asked && BARE_TRUCK.test(line)) return 'road';
  if (asked && BARE_AIR.test(line)) return 'air';
  let said: 'road' | 'air' | 'both' | null = null;
  for (const st of statementsOf(line, CLAUSE)) {
    const c = roadChoiceIn(st);
    if (c === null) continue;
    const question = /[?？؟]\s*$/u.test(st);
    const road = c === 'not_air' ? 'road' : c === 'not_road' ? 'air' : c;
    if (question && road !== 'air') continue;
    // Two statements that choose two roads choose neither.
    said = said !== null && said !== road ? 'both' : road;
  }
  if (said) return said;
  return airMentionIn(line) ? 'air_spoken' : null;
}

/** The state after these lines. Pure; a line already counted changes nothing, so a burst read twice is read once. */
export function roadAfter(prior: RoadState, lines: readonly RoadLine[]): RoadState {
  let s = prior;
  for (const l of [...lines].sort((a, b) => (a.tgMessageId < b.tgMessageId ? -1 : a.tgMessageId > b.tgMessageId ? 1 : 0))) {
    if (s.confirmedTgMessageId !== null && l.tgMessageId <= s.confirmedTgMessageId) continue;
    if (s.airSpokenTgMessageId !== null && l.tgMessageId <= s.airSpokenTgMessageId) continue;
    const said = roadSaidIn(l.text, s.status === 'asked' && s.askedAt !== null && l.at.getTime() >= s.askedAt.getTime());
    if (said === null) continue;
    if (said === 'road' || said === 'air') {
      s = { ...s, status: 'confirmed', road: said, confirmedTgMessageId: l.tgMessageId, confirmedAt: l.at, airSpokenTgMessageId: null };
    } else if (s.status === 'confirmed' && s.road === 'air' && said === 'air_spoken') {
      continue;
    } else {
      // The flight came up after a truck was settled, or both roads at once: nobody has answered now.
      s = { ...s, status: 'unknown', road: null, confirmedTgMessageId: null, confirmedAt: null, askedAt: null, airSpokenTgMessageId: l.tgMessageId };
    }
  }
  return s;
}

/** An answer grows old with its cargo: past the days he set, the next cargo is asked about again. */
export function roadNow(s: RoadState, ttlDays: number, now: Date): RoadState {
  if (s.status !== 'confirmed' || s.confirmedAt === null) return s;
  return now.getTime() - s.confirmedAt.getTime() > ttlDays * 86_400_000 ? { ...NO_ROAD, confirmedTgMessageId: null, airSpokenTgMessageId: s.confirmedTgMessageId } : s;
}

/** The chat's road, read with the customer's lines in sight and stored when they changed it. */
export async function readRoad(chat: { managerUserId: string; peerId: bigint }, lines: readonly RoadLine[], ttlDays: number, now: Date): Promise<RoadState> {
  const [row] = await db
    .select()
    .from(agentChatRoads)
    .where(and(eq(agentChatRoads.managerUserId, chat.managerUserId), eq(agentChatRoads.peerId, chat.peerId)));
  const prior: RoadState = row
    ? {
        road: row.road as BlockRoad | null,
        status: row.status as RoadStatus,
        askedAt: row.askedAt,
        confirmedTgMessageId: row.confirmedTgMessageId,
        confirmedAt: row.confirmedAt,
        airSpokenTgMessageId: row.airSpokenTgMessageId,
      }
    : NO_ROAD;
  const next = roadNow(roadAfter(prior, lines), ttlDays, now);
  if (next !== prior) await store(chat, { ...next, askedDraftId: next.status === 'asked' ? (row?.askedDraftId ?? null) : null });
  return next;
}

async function store(chat: { managerUserId: string; peerId: bigint }, s: RoadState & { askedDraftId: string | null }): Promise<void> {
  const values = {
    road: s.road,
    status: s.status,
    askedAt: s.askedAt,
    askedDraftId: s.askedDraftId,
    confirmedTgMessageId: s.confirmedTgMessageId,
    confirmedAt: s.confirmedAt,
    airSpokenTgMessageId: s.airSpokenTgMessageId,
    updatedAt: new Date(),
  };
  await db
    .insert(agentChatRoads)
    .values({ managerUserId: chat.managerUserId, peerId: chat.peerId, ...values })
    .onConflictDoUpdate({ target: [agentChatRoads.managerUserId, agentChatRoads.peerId], set: values });
}

/** The question went into a draft: a bare «авто» is its answer from now on. A road already confirmed is not unsettled. */
export async function markRoadAsked(chat: { managerUserId: string; peerId: bigint }, draftId: string, now: Date): Promise<void> {
  await db
    .insert(agentChatRoads)
    .values({ managerUserId: chat.managerUserId, peerId: chat.peerId, status: 'asked', askedDraftId: draftId, askedAt: now, updatedAt: now })
    // A road the customer confirmed while this reply was being written stands.
    .onConflictDoUpdate({
      target: [agentChatRoads.managerUserId, agentChatRoads.peerId],
      set: { status: 'asked', askedDraftId: draftId, askedAt: now, updatedAt: now },
      setWhere: eq(agentChatRoads.status, 'unknown'),
    });
}
