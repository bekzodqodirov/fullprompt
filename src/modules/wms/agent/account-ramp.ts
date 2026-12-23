import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentAccountsReady } from './config';

/**
 * Which ramp an account is on (stage 7 P4). A file of its own because the listener's send step reads it: the reserve's
 * doors and their settings stay out of the listener's bundle.
 *
 * The ramp has always been the AGENT's — the day it was first switched on, against his own thirty days of sending
 * before it. A number that takes over later starts its own (`agent_accounts.ramp_started_at`), and it has no history
 * to average: it carries a figure somebody chose.
 */
export interface AccountRamp {
  startedAt: Date | null;
  /** Null = the average of his own sends before the start; a number = the chosen daily ceiling of the ramp. */
  perDay: number | null;
}

/** The rule, pure. An agent never switched on has no ramp at all, whatever a row says: its ceiling is zero. */
export function rampOf(
  agentStartedAt: Date | null,
  row: { rampStartedAt: Date | null; rampPerDay: number } | null,
): AccountRamp {
  if (!agentStartedAt || !row?.rampStartedAt) return { startedAt: agentStartedAt, perDay: null };
  return { startedAt: row.rampStartedAt, perDay: row.rampPerDay };
}

/** The ramp of one account, on the pool. One migration behind it is the agent's own, as before. */
export async function rampFor(managerUserId: string, agentStartedAt: Date | null): Promise<AccountRamp> {
  if (!agentStartedAt || !(await agentAccountsReady())) return rampOf(agentStartedAt, null);
  const [row] = await db.execute<{ at: string | Date | null; per_day: number }>(sql`
    SELECT ramp_started_at AS at, ramp_per_day AS per_day FROM agent_accounts
     WHERE manager_user_id = ${managerUserId}::uuid`);
  return rampOf(
    agentStartedAt,
    row ? { rampStartedAt: row.at === null ? null : new Date(row.at), rampPerDay: Number(row.per_day) } : null,
  );
}
