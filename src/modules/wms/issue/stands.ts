import { sql, type SQL } from 'drizzle-orm';

/**
 * What a handover STILL handed over, once cartons can come back (docs/YUK-
 * BERISH.md §4, his 5a: «adashib ko'p berib yuborilsa — Qaytarish»).
 *
 * A return deletes nothing: the `issued` movement stays in the ledger and an
 * `issue_returned` movement of the SAME handover answers it. So every reader
 * of «what did this handover hand» asks this one sentence (#513) — the act,
 * the customer's message, the client's history, the funnel's trigger, the debt
 * register — and none of them restates it.
 *
 * A return answers the issue it FOLLOWS and no later one: a carton that came
 * back can be written out under the same handover once more, when a loader
 * proves another of its lot was the one that stayed (`counted-out-swap.ts`).
 * In the ledger's own order (`id`) — `created_at` is a transaction's start,
 * and a transaction that waited for a lock writes later than it began.
 */
export const RETURN_CAUSE = 'issue_returned';
/**
 * …and the books corrected, not the cargo (`counted-out-swap.ts`): this carton
 * was written out by a COUNT and is standing here after all, so another carton
 * of its lot is written out in its place, under the same handover. It never
 * left, so it is neither handed nor returned.
 */
export const SWAP_CAUSE = 'issue_swapped';

const alias = (name: string): SQL => {
  if (!/^"?[a-z_][a-z0-9_]*"?$/.test(name)) throw new Error(`bad alias ${name}`);
  return sql.raw(name);
};

/**
 * Spelled so that no index answers it: a carton has a handful of movements, a
 * handover thousands. As a plain equality the planner ANDs the carton's rows
 * with the whole handover's, once per carton — 0.35 ms each on a handover of
 * 1,600, and the square of it for the handover.
 */
const sameHandover = (row: 'back' | 'nx', im: SQL): SQL =>
  sql`${sql.raw(row)}.ref_type IS NOT DISTINCT FROM 'handover' AND ${sql.raw(row)}.ref_id IS NOT DISTINCT FROM ${im}.ref_id`;

/** The issued movement `m` (ref = its handover) stands: its carton did not come back. */
export function issueStandsSql(m: string): SQL {
  const im = alias(m);
  return sql`NOT EXISTS (
    SELECT 1 FROM box_movements back
     WHERE back.box_id = ${im}.box_id AND ${sameHandover('back', im)}
       AND back.id > ${im}.id
       AND back.cause IN (${sql.raw(`'${RETURN_CAUSE}', '${SWAP_CAUSE}'`)}))`;
}

/**
 * …and it was really handed, returned since or not: the count did not merely
 * name the wrong carton. Asked of what happened to the carton NEXT under this
 * handover — one handed, returned and later named wrongly was handed once.
 */
export function issueRealSql(m: string): SQL {
  const im = alias(m);
  return sql`COALESCE((
    SELECT nx.cause FROM box_movements nx
     WHERE nx.box_id = ${im}.box_id AND ${sameHandover('nx', im)} AND nx.id > ${im}.id
     ORDER BY nx.id LIMIT 1), '') <> ${sql.raw(`'${SWAP_CAUSE}'`)}`;
}

/**
 * Everything this handover (`h.id`) handed came back — it handed nothing in
 * the end. False for a handover nothing came back from, and for one older than
 * the movement ledger: only a RETURN can make it true.
 */
export function handoverGoneSql(h: string): SQL {
  const id = sql`${alias(h)}.id`;
  return sql`(EXISTS (
      SELECT 1 FROM box_movements gb
       WHERE gb.ref_type = 'handover' AND gb.ref_id = ${id} AND gb.cause = ${sql.raw(`'${RETURN_CAUSE}'`)})
    AND NOT EXISTS (
      SELECT 1 FROM box_movements gi
       WHERE gi.ref_type = 'handover' AND gi.ref_id = ${id} AND gi.cause = 'issued' AND ${issueStandsSql('gi')}))`;
}
