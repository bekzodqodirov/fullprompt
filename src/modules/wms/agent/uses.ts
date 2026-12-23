import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentActionUses, agentDrafts, tgMessages } from '../../platform/db/schema';
import { clipText } from '../../platform/telegram/format';
import { autoFeedback, mayArmAuto } from './auto-send';
import { lastFourOfCards } from './colleague';
import { agentGuardReady } from './config';
import { askedLineSql, turnTextSql } from './outbox-parts';
import { chatHrefOf, draftsSeenBy, type WebViewer } from './web-page';

/**
 * «Nazoratda» — the AI did it by itself and every use waits in ONE list until a person has looked (stage 3b §4.1).
 * The list is of REPLIES, not of uses: one reply that states a price and an address is read once, and one press
 * answers for every right it used.
 */

/** The unseen uses the list and the badge both count — one sentence. */
export const USE_UNSEEN = and(eq(agentActionUses.position, 'nazoratda'), isNull(agentActionUses.seenAt));

/** How many replies the page draws; the count beside the heading is always the true one. */
export const USES_SHOWN = 30;

export interface UseRow {
  draftId: string;
  actions: string[];
  usedAt: Date;
  customer: string;
  reply: string;
  mayMark: boolean;
  chatHref: string | null;
}

export async function unseenUses(viewer: WebViewer): Promise<number> {
  if (!(await agentGuardReady())) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(DISTINCT ${agentActionUses.draftId})::int` })
    .from(agentActionUses)
    .innerJoin(agentDrafts, eq(agentDrafts.id, agentActionUses.draftId))
    .where(and(USE_UNSEEN, draftsSeenBy(viewer)));
  return Number(row?.n ?? 0);
}

export async function usesView(
  viewer: WebViewer & { roles: readonly string[] },
): Promise<{ rows: UseRow[]; total: number }> {
  if (!(await agentGuardReady())) return { rows: [], total: 0 };
  const newest = sql<Date>`max(${agentActionUses.usedAt})`;
  const [total, groups] = await Promise.all([
    unseenUses(viewer),
    db
      .select({
        draftId: agentDrafts.id,
        actions: sql<string[]>`array_agg(DISTINCT ${agentActionUses.action})`,
        usedAt: newest.mapWith(agentActionUses.usedAt),
      })
      .from(agentActionUses)
      .innerJoin(agentDrafts, eq(agentDrafts.id, agentActionUses.draftId))
      .where(and(USE_UNSEEN, draftsSeenBy(viewer)))
      .groupBy(agentDrafts.id)
      .orderBy(desc(newest))
      .limit(USES_SHOWN),
  ]);
  if (groups.length === 0) return { rows: [], total };
  const drafts = await db
    .select({
      d: agentDrafts,
      reply: turnTextSql(sql`${agentDrafts}.id`, { sentOnly: true }),
      customer: tgMessages.body,
    })
    .from(agentDrafts)
    .leftJoin(
      tgMessages,
      and(
        eq(tgMessages.managerUserId, agentDrafts.managerUserId),
        eq(tgMessages.peerId, agentDrafts.peerId),
        sql`${tgMessages.tgMessageId} = coalesce(${askedLineSql(agentDrafts)}, ${agentDrafts.anchorTgMessageId})`,
      ),
    )
    .where(inArray(agentDrafts.id, groups.map((g) => g.draftId)));
  const byId = new Map(drafts.map((r) => [r.d.id, r]));
  const may = new Map<string, boolean>();
  for (const holder of new Set(drafts.map((r) => r.d.managerUserId))) may.set(holder, await mayArmAuto(viewer, holder));
  const rows = groups.flatMap((g): UseRow[] => {
    const r = byId.get(g.draftId);
    if (!r) return [];
    return [
      {
        draftId: g.draftId,
        actions: [...g.actions].sort(),
        usedAt: g.usedAt,
        customer: clipText((r.customer ?? '').trim() || '—', 500),
        reply: lastFourOfCards(r.reply ?? r.d.finalBody ?? r.d.proposedBody ?? '').trim(),
        mayMark: may.get(r.d.managerUserId) === true,
        chatHref: chatHrefOf(r.d),
      },
    ];
  });
  return { rows, total };
}

export type UseMarkRefusal = 'not_ready' | 'not_found' | 'already' | 'forbidden';

/**
 * «Ko'rdim» or «Xato» on one reply. The door is the daily sample's (`mayArmAuto`, asked of the reply's own holder), and
 * «Xato» is the card's own 👎 first, for the same reason: a mistake said here and not there would leave the AI
 * answering that chat. Both presses compare-and-set on «nobody has looked yet», so the second of two people is told.
 */
export async function markUse(
  actor: { id: string; roles: readonly string[] },
  input: { draftId: string; mark: 'seen' | 'mistake' },
  now: Date = new Date(),
): Promise<{ ok: true; disarmed: boolean } | { ok: false; code: UseMarkRefusal }> {
  if (!(await agentGuardReady())) return { ok: false, code: 'not_ready' };
  const rows = await db
    .select({ managerUserId: agentActionUses.managerUserId, seenAt: agentActionUses.seenAt })
    .from(agentActionUses)
    .where(and(eq(agentActionUses.draftId, input.draftId), eq(agentActionUses.position, 'nazoratda')));
  const [first] = rows;
  if (!first) return { ok: false, code: 'not_found' };
  if (!(await mayArmAuto(actor, first.managerUserId))) return { ok: false, code: 'forbidden' };
  if (rows.every((r) => r.seenAt !== null)) return { ok: false, code: 'already' };
  let disarmed = false;
  if (input.mark === 'mistake') {
    const fb = await autoFeedback(actor, input.draftId, now);
    if (!fb.ok && fb.code !== 'already') {
      return { ok: false, code: fb.code === 'not_account_holder' ? 'forbidden' : 'not_found' };
    }
    disarmed = fb.ok && fb.disarmed;
  }
  const marked = await db
    .update(agentActionUses)
    .set({
      seenBy: actor.id,
      seenAt: now,
      ...(input.mark === 'mistake' ? { mistakeAt: now, mistakeSource: 'list', mistakeBy: actor.id } : {}),
    })
    .where(and(eq(agentActionUses.draftId, input.draftId), USE_UNSEEN))
    .returning({ id: agentActionUses.id });
  return marked.length > 0 ? { ok: true, disarmed } : { ok: false, code: 'already' };
}
