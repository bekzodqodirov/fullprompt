import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCodeOpens, notifications } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { cancelOpenedCode, CANCEL_WORDS, openForPress } from './code-cancel';
import type { InboxHandler, InboxPressOut } from './inbox-door';
import { editAgentCopies, PURGED_CARD_TEXT, type AgentCopy } from './purge';

/**
 * The buttons that stand on a code the AI's number opened (stage 5 P2, P6): `kt` / `kw` take it back — with a line to
 * the customer or without one — `kr` says it was right, `ky` closes a code that stood without cargo, `kn` keeps it.
 * WHO may press is asked by `openForPress` every time; the row's own state makes a second press a sentence.
 */

/**
 * Every copy of the cards about this code says how it ended and loses its buttons — the presser's and his colleague's.
 * The act's own card is drawn from its facts instead (`redrawActCard`), being a case with a life of its own.
 */
export async function settleOpenCards(openId: string, headline: string): Promise<void> {
  try {
    const rows = await db
      .update(notifications)
      .set({
        payload: sql`${notifications.payload} || jsonb_build_object('codeOpen', NULL, 'text', ${headline}::text || E'\n\n' || (${notifications.payload}->>'text'))`,
      })
      .where(
        and(
          eq(notifications.type, 'AgentCase'),
          sql`${notifications.payload}->'codeOpen'->>'id' = ${openId.toLowerCase()}`,
          sql`${notifications.payload}->>'caseId' IS NULL`,
          sql`(${notifications.payload}->>'text') IS DISTINCT FROM ${PURGED_CARD_TEXT}`,
        ),
      )
      .returning({ id: notifications.id, type: notifications.type, payload: notifications.payload, userId: notifications.userId });
    const copies: AgentCopy[] = rows.map((r) => ({ id: r.id, type: r.type, payload: (r.payload ?? {}) as Record<string, unknown>, userId: r.userId }));
    await editAgentCopies(copies);
  } catch (err) {
    logger.warn({ err, openId }, '[agent] the cards of a code were not settled');
  }
}

const cancelPress =
  (reason: 'wrong' | 'idle', tell: boolean): InboxHandler =>
  async (userId, openId, _digest, now): Promise<InboxPressOut> => {
    const r = await cancelOpenedCode({ id: userId }, openId, { reason, tell }, { actorId: userId }, now);
    if (!r.ok) return { toast: CANCEL_WORDS[r.refusal], ...(r.refusal === 'already' || r.refusal === 'gone' ? { closeButtons: true } : {}) };
    await settleOpenCards(openId, reason === 'wrong' ? `↩️ ${r.code} bekor qilindi` : `🕸 ${r.code} yopildi`);
    const { redrawActCardOf } = await import('./act-card');
    await redrawActCardOf(openId);
    if (reason === 'idle') return { toast: `🕸 ${r.code} yopildi — bu raqam qayta ishlatilmaydi`, closeButtons: true };
    // What became of the customer and the card is said to the whole pair by the cancel itself.
    return { toast: `↩️ ${r.code} bekor qilindi`, closeButtons: true };
  };

export const cancelAndTell = cancelPress('wrong', true);
export const cancelSilently = cancelPress('wrong', false);
export const closeIdle = cancelPress('idle', false);

/** «👍 To'g'ri»: a person looked at the code the machine opened alone. */
export const rightCode: InboxHandler = async (userId, openId, _digest, now) => {
  const door = await openForPress(userId, openId);
  if ('refusal' in door) return { toast: CANCEL_WORDS[door.refusal] };
  if (door.row.cancelledAt) return { toast: CANCEL_WORDS.already, closeButtons: true };
  const [seen] = await db
    .update(agentCodeOpens)
    .set({ reviewedAt: now, reviewedBy: userId })
    .where(and(eq(agentCodeOpens.id, door.row.id), isNull(agentCodeOpens.reviewedAt)))
    .returning({ id: agentCodeOpens.id });
  // The cancel stays on the card: «to'g'ri» today and a mistake found tomorrow is an ordinary week.
  return { toast: seen ? '👍 Belgilandi' : 'Allaqachon tekshirilgan' };
};

/** «Tursin»: never offered again — the row says a person answered. */
export const keepIdle: InboxHandler = async (userId, openId, _digest, now) => {
  const door = await openForPress(userId, openId);
  if ('refusal' in door) return { toast: CANCEL_WORDS[door.refusal] };
  if (door.row.cancelledAt) return { toast: CANCEL_WORDS.already, closeButtons: true };
  const [kept] = await db
    .update(agentCodeOpens)
    .set({ idleKeptAt: now })
    .where(and(eq(agentCodeOpens.id, door.row.id), isNull(agentCodeOpens.idleKeptAt)))
    .returning({ id: agentCodeOpens.id });
  if (kept) await settleOpenCards(openId, `✅ ${door.row.clientCode} turadi`);
  return { toast: kept ? `✅ ${door.row.clientCode} turadi` : 'Allaqachon javob berilgan', closeButtons: true };
};
