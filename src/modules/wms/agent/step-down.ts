import { and, desc, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentActionSteps, agentActionUses } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { readyTextSettings } from '../../platform/settings/service';
import type { StepDownReason, StepEvidence } from './acts';
import { agentReadyTextsReady, readAgentConfig } from './config';
import { designated } from './designations';
import { isRightKey, type RightKey } from './right-list';
import { stepRightDown } from './rights';
import { agentPageReaders, agentPageUrl } from './signals';

/**
 * «O'zi tushadi» (stage 3b, second part §4.5): an act the AI got wrong goes back to «So'rab» by itself, and only that
 * act — the prices keep going while the statuses are asked. It never climbs back alone: «Qaytarish» is a person's.
 *
 * A mistake is counted on the USE (`agent_action_uses`), so the same reply marked in two places is one mistake. It
 * works only while «tayyor matn» is on: before that, today's 👎 rule is the whole rule.
 */

export const ACTION_STEP_DOWN = { windowDays: 7, mistakes: 2 } as const;

/** One is enough: cargo sent to the wrong address, or money paid for a truck that is not there, is not undone. */
export const SINGLE_MISTAKE: ReadonlySet<RightKey> = new Set<RightKey>(['tell_china_address', 'tell_status']);

export type MistakeSource = 'sample' | 'nightly' | 'feedback' | 'signal' | 'list';

/** Pure: what this many counted mistakes do to this act. */
export function stepReasonFor(action: RightKey, mistakes: number): StepDownReason | null {
  if (mistakes < 1) return null;
  if (SINGLE_MISTAKE.has(action)) return 'single_mistake';
  return mistakes >= ACTION_STEP_DOWN.mistakes ? 'mistakes' : null;
}

/** What each act is called in the alarm — the same words the page draws (`agentAi.huquq`), in the staff's Uzbek. */
export const RIGHT_WORDS: Record<RightKey, string> = {
  talk: 'Oddiy suhbat',
  quote_fact: 'Bilimlardan ma’lumot aytish',
  tell_status: 'Yuk qayerdaligini aytish',
  tell_china_address: 'Xitoydagi sklad manzilini berish',
  tell_table_price: 'Mashina jadvalidagi yo‘lkira narxini aytish',
  tell_avia_price: 'Avia narxini aytish',
  tell_calc_price: 'VED hisoblagan narxni aytish',
  submit_calc: 'Hisoblatishga yuborish',
  tell_balance: 'Mijozga qarzini aytish',
  media_line: 'Rasm, fayl va ovozga «oldim» deb javob berish',
  say_ai: '«Botmisiz?» degan savolga rostini aytish',
};

export function stepAlarmText(action: RightKey, reason: StepDownReason, mistakes: number): string {
  const why = reason === 'single_mistake' ? '1 ta xato' : `${ACTION_STEP_DOWN.windowDays} kunda ${mistakes} ta xato`;
  return `⬇️ «${RIGHT_WORDS[action]}» endi so‘rab bajariladi: ${why}. Qaytarish: AI sotuvchi → Huquqlar.`;
}

/** `…/huquqlar` is a page of its own, not a section of the AI page. */
export const rightsPageUrl = (): string => `${agentPageUrl()}/huquqlar`;

async function tellStep(action: RightKey, reason: StepDownReason, mistakes: number): Promise<void> {
  const config = await readAgentConfig();
  const people = await designated('supervisor');
  const readers = await agentPageReaders(people, { ownerUserId: config?.ownerUserId ?? null });
  const text = stepAlarmText(action, reason, mistakes);
  for (const userId of people) {
    await notifyStaffTelegram({
      userIds: [userId],
      type: 'AgentForcedOff',
      text: readers.has(userId) ? [text, rightsPageUrl()].join('\n') : text,
    });
  }
}

/** Counts this act's mistakes since the last «Qaytarish» (a restored act starts clean) and steps it down when enough. */
export async function judgeAction(action: string, authorId: string, now: Date = new Date()): Promise<boolean> {
  if (!isRightKey(action)) return false;
  const [last] = await db
    .select({ at: agentActionSteps.restoredAt })
    .from(agentActionSteps)
    .where(and(eq(agentActionSteps.action, action), isNotNull(agentActionSteps.restoredAt)))
    .orderBy(desc(agentActionSteps.restoredAt))
    .limit(1);
  const since = new Date(Math.max(now.getTime() - ACTION_STEP_DOWN.windowDays * 86_400_000, last?.at?.getTime() ?? 0));
  const rows = await db
    .select({ draftId: agentActionUses.draftId, source: agentActionUses.mistakeSource, at: agentActionUses.mistakeAt })
    .from(agentActionUses)
    .where(and(eq(agentActionUses.action, action), eq(agentActionUses.releasedBy, 'machine'), gt(agentActionUses.mistakeAt, since)))
    .orderBy(desc(agentActionUses.mistakeAt))
    .limit(20);
  // One reply that did the act in two of its messages is one mistake.
  const byDraft = new Map(rows.flatMap((r) => (r.draftId ? [[r.draftId, r] as const] : [])));
  const reason = stepReasonFor(action, byDraft.size);
  if (reason === null) return false;
  const evidence: StepEvidence[] = [...byDraft].map(([draftId, r]) => ({ draftId, source: r.source ?? 'list', at: (r.at ?? now).toISOString() }));
  const stepped = await stepRightDown({ key: action, authorId, reason, evidence });
  if (stepped) await tellStep(action, reason, byDraft.size);
  return stepped;
}

/**
 * A mistake on one sent reply, from any of the doors. With `action` it is said of that act; without it (a 👎 says «this
 * reply», not «this sentence») it is attributed only when the reply did ONE thing — guessing which of three acts was
 * wrong would take away the two that were right. Never throws: the person's own mark is already stored.
 */
export async function noteMistake(
  input: { draftId: string; source: MistakeSource; by: string; person: boolean; action?: string; note?: string },
  now: Date = new Date(),
): Promise<string | null> {
  try {
    if (!(await agentReadyTextsReady()) || !(await readyTextSettings()).on) return null;
    const uses = await db
      .select({ action: agentActionUses.action })
      .from(agentActionUses)
      .where(and(eq(agentActionUses.draftId, input.draftId), eq(agentActionUses.releasedBy, 'machine')));
    const acts = [...new Set(uses.map((u) => u.action))];
    const action = input.action ?? (acts.length === 1 ? acts[0] : undefined);
    if (action === undefined || !acts.includes(action)) return null;
    await db
      .update(agentActionUses)
      .set({ mistakeAt: now, mistakeSource: input.source, mistakeBy: input.person ? input.by : null, mistakeNote: input.note?.slice(0, 300) ?? null })
      .where(and(eq(agentActionUses.draftId, input.draftId), eq(agentActionUses.action, action), isNull(agentActionUses.mistakeAt)));
    await judgeAction(action, input.by, now);
    return action;
  } catch (err) {
    logger.error({ err, draftId: input.draftId }, '[agent] mistake not attributed');
    return null;
  }
}
