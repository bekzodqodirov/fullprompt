import { and, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../../platform/db/client';
import { clients, clientTransactions, users } from '../../platform/db/schema';
import { costSightFor } from '../costing/cost-sight';
import { pricingSight } from '../finance/pricing-view';
import { auditTrail, costLines, fileLines, moneyWords, withNames } from '../lenta/trail';
import { mayOpenBatchCosts } from './card-door';
import type { BatchHead } from './card-head';
import { linesOfAudit, type LentaLine } from './lenta-lines';

/**
 * Everything that happened to one truck, newest first (docs/PARTIYA-LENTA.md). Nothing is stored for it: the trail is
 * in `audit_log`, the money in its own tables, the files in `attachments` — so a truck from last year has its history
 * too, and a line can never disagree with the record behind it.
 *
 * Money is asked for by the MONEY tabs' own doors (his 1.2 a): a cost line for whoever opens «Xarajatlar» (the VED: his own
 * amounts, the others' types), a price line
 * for whoever opens «Narx». What a reader may not see is not queried.
 */
export async function batchHistory(
  head: BatchHead,
  actor: { id: string; permissions: ReadonlySet<string> },
): Promise<LentaLine[]> {
  const { batch } = head;
  const { permissions } = actor;
  const owner = { kind: 'batch' as const, id: batch.id };
  const [audit, opener, files, costs, prices] = await Promise.all([
    auditTrail(owner),
    db.query.users.findFirst({ where: eq(users.id, batch.createdBy), columns: { fullName: true } }),
    fileLines('batch', [batch.id]),
    mayOpenBatchCosts(permissions) ? costLines(owner, costSightFor(actor)) : [],
    pricingSight(permissions, head.internal) !== 'none' ? priceLines(batch.id) : [],
  ]);

  const lines: LentaLine[] = [
    ...linesOfAudit(audit).filter((line) => !line.results || permissions.has('finance.reports')),
    ...files,
    ...costs,
    ...prices,
    {
      id: 'opened',
      at: batch.createdAt,
      actorId: batch.createdBy,
      actorName: opener?.fullName ?? null,
      icon: '🆕',
      key: 'opened',
      params: { from: head.originName, to: head.destName },
    },
  ];
  // The first carton landed: the scan stamps the truck and writes no audit row of its own.
  if (batch.arrivedAt) {
    lines.push({ id: 'arrived', at: batch.arrivedAt, actorId: null, actorName: null, icon: '📍', key: 'arrived', params: { to: head.destName } });
  }
  return withNames(lines.sort((a, b) => b.at.getTime() - a.at.getTime()));
}

const voider = alias(users, 'voider');

/** What the clients were charged for this truck, and what was taken back. */
async function priceLines(batchId: string): Promise<LentaLine[]> {
  const rows = await db
    .select({
      id: clientTransactions.id,
      at: clientTransactions.createdAt,
      amount: clientTransactions.amount,
      currency: clientTransactions.currency,
      client: clients.clientCode,
      actorId: clientTransactions.createdBy,
      actorName: users.fullName,
      voidedAt: clientTransactions.voidedAt,
      voidReason: clientTransactions.voidReason,
      voiderId: voider.id,
      voiderName: voider.fullName,
    })
    .from(clientTransactions)
    .innerJoin(clients, eq(clientTransactions.clientId, clients.id))
    .innerJoin(users, eq(clientTransactions.createdBy, users.id))
    .leftJoin(voider, eq(clientTransactions.voidedBy, voider.id))
    .where(and(eq(clientTransactions.batchId, batchId), eq(clientTransactions.type, 'charge')));
  return rows.flatMap((row): LentaLine[] => {
    const params = { client: row.client, amount: moneyWords(row.amount, row.currency) };
    const written: LentaLine = {
      id: `p${row.id}`, at: row.at, actorId: row.actorId, actorName: row.actorName, icon: '💰', key: 'price', params,
    };
    if (!row.voidedAt) return [written];
    return [
      written,
      {
        id: `pv${row.id}`, at: row.voidedAt, actorId: row.voiderId, actorName: row.voiderName,
        icon: '✖️', key: 'priceVoided', params, note: row.voidReason ?? undefined,
      },
    ];
  });
}
