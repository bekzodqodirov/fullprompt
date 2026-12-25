import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { tashkentDay } from '../../platform/time/tashkent';
import { agentMoneyReady } from './config';

export interface ConcessionLine {
  usd: number;
  /** The price he was told after it. */
  now: number;
  /** The Tashkent day the customer was told the new price. */
  day: string;
}

/**
 * The discounts the AI's number told a customer about, by deal: the one line that says why the deal's price moved.
 * Only one that REACHED him: a percent pressed whose message never went is nobody's discount. The room it came out of is
 * never here. A client price, so the caller asks its own quote sight first (law 4).
 */
export async function concessionLines(dealIds: readonly string[]): Promise<Map<string, ConcessionLine[]>> {
  const out = new Map<string, ConcessionLine[]>();
  if (dealIds.length === 0 || !(await agentMoneyReady())) return out;
  const rows = await db.execute<{ deal_id: string; usd: string; now: string; told_at: string }>(sql`
    SELECT c.entity_id AS deal_id, c.given_usd AS usd, c.new_total_usd AS now, told.at AS told_at
      FROM agent_concessions c
      JOIN LATERAL (
        SELECT min(q.told_at) AS at
          FROM agent_quotes q
         WHERE q.manager_user_id = c.manager_user_id AND q.peer_id = c.peer_id
           AND q.told_at >= c.decided_at AND q.told_usd = c.new_total_usd
      ) told ON told.at IS NOT NULL
     WHERE c.entity_type = 'deal' AND c.status = 'given' AND c.given_usd > 0
       AND c.entity_id IN (${sql.join(dealIds.map((id) => sql`${id}::uuid`), sql`, `)})
     ORDER BY told.at`);
  for (const row of rows) {
    const line = { usd: Number(row.usd), now: Number(row.now), day: tashkentDay(new Date(row.told_at)) };
    out.set(row.deal_id, [...(out.get(row.deal_id) ?? []), line]);
  }
  return out;
}
