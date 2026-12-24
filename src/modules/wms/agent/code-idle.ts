import { and, asc, eq, isNull, lte, not, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentActs, agentCodeOpens, clients } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { kickTelegramDrain } from '../../platform/notifications/staff';
import { readAgentCodeRules } from '../../platform/settings/service';
import { clipText } from '../../platform/telegram/format';
import { calendarDaysBetween, tashkentDay } from '../../platform/time/tashkent';
import { codeInUseSql } from './code-cancel';
import { agentClosingReady } from './config';
import { queueSeatCard } from './seat-cards';

/**
 * Stage 5 P6 — a code the AI's number opened and no cargo ever came to: a person is ASKED whether it should be closed.
 * Nothing closes by itself, a code is asked about once, and one with any business on it is never offered — the same
 * sentence the cancel refuses by, so a card is never drawn whose button would only be refused.
 */

/** A pile that grew while the setting was off is worked off a day at a time, never as fifty cards in one morning. */
const PER_DAY = 10;

const idleText = (code: string, name: string, days: number): string =>
  `🕸 ${code} (${clipText(name.trim() || '—', 60)}) — ${days} kundan beri yuk yo‘q. Kod yopilsinmi?\n\nYopilsa, mijoz kartasi o‘chadi va bu raqam qayta ishlatilmaydi. Mijozga hech narsa yozilmaydi.`;

export async function sweepIdleCodes(now: Date = new Date()): Promise<number> {
  if (!(await agentClosingReady())) return 0;
  const { idleDays } = await readAgentCodeRules();
  if (idleDays <= 0) return 0;
  const rows = await db
    .select({ id: agentCodeOpens.id, code: agentCodeOpens.clientCode, openedAt: agentCodeOpens.openedAt, name: clients.name, seat: agentActs.managerUserId, peerId: agentActs.peerId })
    .from(agentCodeOpens)
    .innerJoin(clients, eq(clients.id, agentCodeOpens.clientId))
    .leftJoin(agentActs, eq(agentActs.id, agentCodeOpens.actId))
    .where(
      and(
        lte(agentCodeOpens.openedAt, new Date(now.getTime() - idleDays * 86_400_000)),
        isNull(agentCodeOpens.cancelledAt),
        isNull(agentCodeOpens.idleAskedAt),
        isNull(agentCodeOpens.idleKeptAt),
        eq(clients.active, true),
        not(codeInUseSql(sql`"agent_code_opens"."client_id"`, sql`"agent_code_opens"."lead_id"`)),
      ),
    )
    .orderBy(asc(agentCodeOpens.openedAt), asc(agentCodeOpens.id))
    .limit(PER_DAY);
  if (rows.length === 0) return 0;
  const { agentSeatUserId } = await import('../../platform/settings/agent-seat');
  const seatNow = await agentSeatUserId();
  let asked = 0;
  let queued = 0;
  for (const r of rows) {
    const seat = r.seat ?? seatNow;
    if (!seat) continue;
    try {
      // The stamp and the card are one commit: a card nobody got would leave the code asked about for ever.
      queued += await db.transaction(async (tx) => {
        const [mine] = await tx
          .update(agentCodeOpens)
          .set({ idleAskedAt: now })
          .where(and(eq(agentCodeOpens.id, r.id), isNull(agentCodeOpens.idleAskedAt)))
          .returning({ id: agentCodeOpens.id });
        if (!mine) return 0;
        asked += 1;
        return queueSeatCard(
          {
            managerUserId: seat,
            type: 'AgentCase',
            text: idleText(r.code, r.name, calendarDaysBetween(tashkentDay(r.openedAt), tashkentDay(now))),
            extra: { live: false, managerUserId: seat, ...(r.peerId === null ? {} : { peerId: String(r.peerId) }), codeOpen: { id: r.id, kind: 'idle' } },
          },
          tx,
        );
      });
    } catch (err) {
      logger.error({ err, openId: r.id }, '[agent] an idle code was not asked about');
    }
  }
  if (queued > 0) await kickTelegramDrain();
  return asked;
}
