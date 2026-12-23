import { and, desc, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { collectAuditRefs, isUuidShaped } from '../../platform/audit/fields';
import { resolveAuditRefs } from '../../platform/audit/refs';
import { db } from '../../platform/db/client';
import { attachments, auditLog, clients, clientTransactions, costEntries, costTypes, users } from '../../platform/db/schema';
import { pricingSight } from '../finance/pricing-view';
import { mayOpenBatchCosts } from './card-door';
import type { BatchHead } from './card-head';
import { linesOfAudit, type LentaLine } from './lenta-lines';

/** How far back the audit is read: past every real truck's trail, short of a runaway one. */
const AUDIT_CAP = 1000;

/**
 * Everything that happened to one truck, newest first (docs/PARTIYA-LENTA.md). Nothing is stored for it: the trail is
 * in `audit_log`, the money in its own tables, the files in `attachments` — so a truck from last year has its history
 * too, and a line can never disagree with the record behind it.
 *
 * Money is asked for by the MONEY tabs' own doors (his 1.2 a): a cost line for whoever opens «Xarajatlar», a price line
 * for whoever opens «Narx». What a reader may not see is not queried.
 */
export async function batchHistory(head: BatchHead, permissions: ReadonlySet<string>): Promise<LentaLine[]> {
  const { batch } = head;
  const [audit, opener, files, costs, prices] = await Promise.all([
    db
      .select({
        id: auditLog.id,
        actorId: auditLog.actorId,
        actorName: users.fullName,
        action: auditLog.action,
        before: auditLog.before,
        after: auditLog.after,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog)
      .leftJoin(users, eq(auditLog.actorId, users.id))
      .where(and(eq(auditLog.entityType, 'batch'), eq(auditLog.entityId, batch.id)))
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(AUDIT_CAP),
    db.query.users.findFirst({ where: eq(users.id, batch.createdBy), columns: { fullName: true } }),
    db
      .select({
        id: attachments.id,
        name: attachments.fileName,
        at: attachments.createdAt,
        actorId: attachments.uploadedBy,
        actorName: users.fullName,
      })
      .from(attachments)
      .leftJoin(users, eq(attachments.uploadedBy, users.id))
      .where(and(eq(attachments.entityType, 'batch'), eq(attachments.entityId, batch.id))),
    mayOpenBatchCosts(permissions) ? costLines(batch.id) : [],
    pricingSight(permissions, head.internal) !== 'none' ? priceLines(batch.id) : [],
  ]);

  const lines: LentaLine[] = [
    ...linesOfAudit(
      audit.map((row) => ({
        ...row,
        id: String(row.id),
        before: (row.before ?? null) as Record<string, unknown> | null,
        after: (row.after ?? null) as Record<string, unknown> | null,
      })),
    ).filter((line) => !line.results || permissions.has('finance.reports')),
    ...files.map(
      (file): LentaLine => ({
        id: `f${file.id}`,
        at: file.at,
        actorId: file.actorId,
        actorName: file.actorName,
        icon: '📎',
        key: 'fileAdded',
        params: { name: file.name },
      }),
    ),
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

/** Ids → names, once for the whole trail; an id nobody can name reads «—», a recorded column's as it was recorded. */
async function withNames(lines: LentaLine[]): Promise<LentaLine[]> {
  const wanted = collectAuditRefs(lines.flatMap((line) => (line.field ? [line.field] : [])));
  for (const line of lines) {
    for (const ref of Object.values(line.refs ?? {})) {
      if (ref.id) wanted.set(ref.kind, (wanted.get(ref.kind) ?? new Set()).add(ref.id));
    }
  }
  if (wanted.size === 0) return lines;
  const names = await resolveAuditRefs(wanted);
  const named = (value: unknown) => (isUuidShaped(value) ? (names.get(value) ?? value) : value);
  return lines.map((line) => ({
    ...line,
    params: {
      ...line.params,
      ...Object.fromEntries(Object.entries(line.refs ?? {}).map(([param, ref]) => [param, names.get(ref.id) ?? '—'])),
    },
    ...(line.field ? { field: { ...line.field, before: named(line.field.before), after: named(line.field.after) } } : {}),
  }));
}

const voider = alias(users, 'voider');
const money = (amount: string, currency: string) =>
  `${Number(amount).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${currency}`;

/**
 * The truck's bills. The grid saves one row per prixod in one press, so rows of one type, person, currency and minute
 * are one line with their sum — twelve prixods' customs is one thing the accountant did.
 */
async function costLines(batchId: string): Promise<LentaLine[]> {
  const minute = sql`date_trunc('minute', ${costEntries.createdAt})`;
  const voidMinute = sql`date_trunc('minute', ${costEntries.voidedAt})`;
  const base = {
    id: sql<string>`min(${costEntries.id}::text)`,
    type: costTypes.name,
    currency: costEntries.currency,
    amount: sql<string>`sum(${costEntries.amount})`,
  };
  const [entered, voided] = await Promise.all([
    db
      .select({ ...base, at: sql<string>`max(${costEntries.createdAt})`, actorId: users.id, actorName: users.fullName })
      .from(costEntries)
      .innerJoin(costTypes, eq(costEntries.costTypeId, costTypes.id))
      .innerJoin(users, eq(costEntries.enteredBy, users.id))
      .where(eq(costEntries.batchId, batchId))
      .groupBy(costTypes.name, costEntries.currency, users.id, users.fullName, minute),
    db
      .select({
        ...base,
        at: sql<string>`max(${costEntries.voidedAt})`,
        reason: sql<string | null>`max(${costEntries.voidReason})`,
        actorId: voider.id,
        actorName: voider.fullName,
      })
      .from(costEntries)
      .innerJoin(costTypes, eq(costEntries.costTypeId, costTypes.id))
      .leftJoin(voider, eq(costEntries.voidedBy, voider.id))
      .where(and(eq(costEntries.batchId, batchId), sql`${costEntries.voidedAt} IS NOT NULL`))
      .groupBy(costTypes.name, costEntries.currency, voider.id, voider.fullName, voidMinute),
  ]);
  return [
    ...entered.map(
      (row): LentaLine => ({
        id: `c${row.id}`,
        at: new Date(row.at),
        actorId: row.actorId,
        actorName: row.actorName,
        icon: '💸',
        key: 'cost',
        params: { type: row.type, amount: money(row.amount, row.currency) },
      }),
    ),
    ...voided.map(
      (row): LentaLine => ({
        id: `cv${row.id}`,
        at: new Date(row.at),
        actorId: row.actorId,
        actorName: row.actorName,
        icon: '✖️',
        key: 'costVoided',
        params: { type: row.type, amount: money(row.amount, row.currency) },
        note: row.reason ?? undefined,
      }),
    ),
  ];
}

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
    const params = { client: row.client, amount: money(row.amount, row.currency) };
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
