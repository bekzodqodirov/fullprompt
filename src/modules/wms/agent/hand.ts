import { sql, type SQL } from 'drizzle-orm';
import { agentDrafts } from '../../platform/db/schema';
import type { DraftPolicyJson } from './types';

/**
 * Whose hands a draft is in (stage 1b, review OWN-1). The AI's own number has two people — the rahbar and the
 * o‘rinbosar (speakers.ts) — and a card that climbed hangs in both chats. «✏️ O‘zgartirish» and «✍️ Savolga javob» are
 * waits for ONE person's words: while he is typing them, a colleague's ✅ would send the very text he is correcting, and
 * a colleague's ✏️ would take the card from under him. So the press names its person and its end:
 *
 *  - `policy.editing` (✏️) and `policy.answering` (✍️) carry `by` and `until`; each press removes the other's mark, so a
 *    draft has one hand at a time;
 *  - until then only that person may ✅, ✏️, ✍️ or 📝 it, and nobody else's words are placed on it; ❌ and 🙋 are never
 *    held — they end the reply, or take the whole chat, and are the way past a hand that cannot be waited for;
 *  - after it nobody is held: the bot itself has stopped waiting for his text by then (agent-bot `AGENT_WAIT_TTL_MS`,
 *    the same half hour), and the minute sweep hands the draft back to `pending` (jobs `releaseForgottenEdits`) — a
 *    draft left `editing` never climbs and answers no new line, so without that a forgotten ✏️ cost the customer's day.
 *
 * A mark without a person — a draft opened before stage 1b — holds nobody, as it never did. Every press asks the pure
 * half for its words and carries the SQL half in its own compare-and-set, so two presses in one second cannot both win.
 *
 * And whose WORDS a draft holds (`placedWords`): the hand is about who is typing now, this is about what is already
 * written — the card, 🙋, ✍️, the price rule and a second person's text all ask it.
 */

/** How long ✏️ and ✍️ wait for their person's words — the bot's one-text wait's own half hour (agent-bot). */
export const HAND_MS = 30 * 60_000;

export interface DraftHand {
  by: string;
  until: Date;
  /** What it is open for: ✏️ his own words, ✍️ his answer — or the answer is given and the AI is writing from it. */
  act: 'edit' | 'answer' | 'answered';
}

type HandDraft = { status: string; policy: unknown };

/** The mark a press writes — `on: 'page'` when the box it opens is the page's (types `editing`). */
export function handMark(by: string, now: Date, on?: 'page'): { by: string; until: string; on?: 'page' } {
  return { by, until: new Date(now.getTime() + HAND_MS).toISOString(), ...(on ? { on } : {}) };
}

/** Pure: whose hands the draft is in, whether or not his time has run out — null when it is not open, or names nobody. */
export function handOf(d: HandDraft): DraftHand | null {
  if (d.status !== 'editing') return null;
  const p = (d.policy ?? {}) as Partial<DraftPolicyJson>;
  const mark = p.editing ?? p.answering;
  if (!mark || typeof mark.by !== 'string') return null;
  const until = new Date(mark.until);
  if (Number.isNaN(until.getTime())) return null;
  // An answer older than the press belongs to an earlier ✍️ (types `answering`).
  const answered = !p.editing && p.ownerAnswer !== undefined && p.answering !== undefined && p.ownerAnswer.at >= p.answering.since;
  return { by: mark.by.toLowerCase(), until, act: p.editing ? 'edit' : answered ? 'answered' : 'answer' };
}

/** Pure: the person who holds the draft against this one right now — null when nobody does. */
export function heldByOther(d: HandDraft, actorId: string, now: Date): DraftHand | null {
  const hand = handOf(d);
  if (!hand || hand.by === actorId.toLowerCase() || hand.until.getTime() <= now.getTime()) return null;
  return hand;
}

/**
 * Pure: the draft is open and nobody can be typing for it any more: the half hour is over. Not once the ✍️ answer is
 * given — the AI is writing from it, and the sweep has its own time for that (jobs `releaseForgottenAnswers`).
 */
export function handRanOut(d: HandDraft, now: Date): boolean {
  if (d.status !== 'editing') return false;
  const p = (d.policy ?? {}) as Partial<DraftPolicyJson>;
  const mark = p.editing ?? p.answering;
  if (!mark) return false;
  if (!p.editing && p.ownerAnswer !== undefined && p.answering !== undefined && p.ownerAnswer.at >= p.answering.since) return false;
  const until = new Date(mark.until).getTime();
  return !Number.isNaN(until) && until <= now.getTime();
}

/**
 * Pure: whose words the draft holds — null while they are the AI's own. `by` is null when nobody recorded the person
 * (placed before stage 1b's mark): then no name is said and nobody is refused, as before.
 */
export function placedWords(d: { finalBody: string | null; policy: unknown; kind?: string }): { by: string | null } | null {
  const by = ((d.policy ?? {}) as Partial<DraftPolicyJson>).ownText?.by;
  if (typeof by === 'string' && by !== '') return { by: by.toLowerCase() };
  return d.finalBody !== null || d.kind === 'price' ? { by: null } : null;
}

/**
 * Pure: the person whose placed words this one may not write over — null when they may. Words are changed through ✏️:
 * a writer who opened it has read them, whoever's they are; one whose text comes without it — a page box opened before
 * a colleague placed theirs, a swipe-reply typed an hour late — has not, and it used to replace them in silence.
 */
export function wordsOfOther(d: HandDraft & { finalBody: string | null }, actorId: string): string | null {
  const by = placedWords(d)?.by ?? null;
  const me = actorId.toLowerCase();
  if (by === null || by === me) return null;
  const open = ((d.policy ?? {}) as Partial<DraftPolicyJson>).editing;
  return d.status === 'editing' && open?.by.toLowerCase() === me ? null : by;
}

/** The mark as the row holds it: the ✏️'s, else the ✍️'s (`handOf`'s own order). */
const MARK = sql`coalesce(${agentDrafts.policy}->'editing', ${agentDrafts.policy}->'answering')`;

/** `heldByOther(…) === null`, in the UPDATE that acts on the answer — «not true», because a mark may name nobody. */
export function notHeldByOther(actorId: string, now: Date): SQL {
  return sql`(${agentDrafts.status} = 'editing'
    AND lower(${MARK}->>'by') <> ${actorId.toLowerCase()}
    AND (${MARK}->>'until')::timestamptz > ${now.toISOString()}::timestamptz) IS NOT TRUE`;
}

/** `wordsOfOther(…) === null`, in the UPDATE that places the text: a colleague's words may land in between. */
export function wordsNotAnothers(actorId: string): SQL {
  const me = actorId.toLowerCase();
  return sql`(coalesce(lower(${agentDrafts.policy}->'ownText'->>'by'), ${me}) = ${me}
    OR (${agentDrafts.status} = 'editing' AND lower(${agentDrafts.policy}->'editing'->>'by') = ${me}))`;
}

/** The open draft is this person's to close — his own mark, or one that names nobody. A colleague's stays open. */
export function handIsNotAnothers(actorId: string): SQL {
  return sql`coalesce(lower(${MARK}->>'by'), ${actorId.toLowerCase()}) = ${actorId.toLowerCase()}`;
}
