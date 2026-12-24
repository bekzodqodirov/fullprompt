import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentSignalAcks, agentSignals, notifications } from '../../platform/db/schema';
import { agentInboxReady } from './config';

export type AckOutcome = 'acked' | 'already' | 'not_yours' | 'not_ready';

/**
 * «✅ Tekshirdim» on a signal (stage 3a §5): one row, and it leaves everybody's inbox. Whoever was SENT the signal may
 * tick it — his own notification row is the proof, as for a swipe-reply — and nobody else: the button travels with a
 * forwarded card.
 */
export async function ackSignal(userId: string, signalId: string, now: Date = new Date()): Promise<AckOutcome> {
  if (!(await agentInboxReady())) return 'not_ready';
  const id = signalId.toLowerCase();
  const [sent] = await db
    .select({ id: agentSignals.id })
    .from(agentSignals)
    .innerJoin(
      notifications,
      and(eq(notifications.userId, userId), eq(notifications.type, 'AgentSignal'), sql`${notifications.payload}->>'signalId' = ${agentSignals.id}::text`),
    )
    .where(eq(agentSignals.id, id))
    .limit(1);
  if (!sent) return 'not_yours';
  const done = await db
    .insert(agentSignalAcks)
    .values({ signalId: id, ackedBy: userId, ackedAt: now })
    .onConflictDoNothing({ target: agentSignalAcks.signalId })
    .returning({ id: agentSignalAcks.signalId });
  return done.length > 0 ? 'acked' : 'already';
}
