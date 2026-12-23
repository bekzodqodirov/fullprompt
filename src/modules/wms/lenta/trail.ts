import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { collectAuditRefs, isUuidShaped } from '../../platform/audit/fields';
import { resolveAuditRefs } from '../../platform/audit/refs';
import { db } from '../../platform/db/client';
import { attachments, auditLog, costEntries, costTypes, users } from '../../platform/db/schema';
import type { LentaAuditRow, LentaLine } from '../batches/lenta-lines';
import type { CostSight } from '../costing/cost-sight';
import type { LentaOwner } from './notes';

/** What a truck's «Lenta» and a factory trip's read alike: the audit, the files, the bills, the names behind ids. */

/** How far back the audit is read: past every real truck's trail, short of a runaway one. */
const AUDIT_CAP = 1000;

export async function auditTrail(owner: LentaOwner): Promise<LentaAuditRow[]> {
  const rows = await db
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
    .where(and(eq(auditLog.entityType, owner.kind), eq(auditLog.entityId, owner.id)))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(AUDIT_CAP);
  return rows.map((row) => ({
    ...row,
    id: String(row.id),
    before: (row.before ?? null) as Record<string, unknown> | null,
    after: (row.after ?? null) as Record<string, unknown> | null,
  }));
}

export async function fileLines(entityType: string, entityIds: string[]): Promise<LentaLine[]> {
  if (entityIds.length === 0) return [];
  const files = await db
    .select({
      id: attachments.id,
      name: attachments.fileName,
      at: attachments.createdAt,
      actorId: attachments.uploadedBy,
      actorName: users.fullName,
    })
    .from(attachments)
    .leftJoin(users, eq(attachments.uploadedBy, users.id))
    .where(and(eq(attachments.entityType, entityType), inArray(attachments.entityId, entityIds)));
  return files.map((file) => ({
    id: `f${file.id}`,
    at: file.at,
    actorId: file.actorId,
    actorName: file.actorName,
    icon: '📎',
    key: 'fileAdded',
    params: { name: file.name },
  }));
}

/** Ids → names, once for the whole trail; an id nobody can name reads «—», a recorded column's as it was recorded. */
export async function withNames(lines: LentaLine[]): Promise<LentaLine[]> {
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
export const moneyWords = (amount: string, currency: string) =>
  `${Number(amount).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${currency}`;

/**
 * The bills of one truck or one trip. The grid saves one row per prixod in one press, so rows of one type, person, currency and minute
 * are one line with their sum — twelve prixods' customs is one thing the accountant did.
 *
 * `sight` is the cost card's own (`costSightFor`): the VED reads the amounts he typed and the TYPES of the rest, because
 * the whole list beside the truck's kg and m³ is the tannarx.
 */
export async function costLines(owner: LentaOwner, sight: CostSight): Promise<LentaLine[]> {
  const mine = eq(owner.kind === 'batch' ? costEntries.batchId : costEntries.pickupId, owner.id);
  const minute = sql`date_trunc('minute', ${costEntries.createdAt})`;
  const voidMinute = sql`date_trunc('minute', ${costEntries.voidedAt})`;
  const base = {
    id: sql<string>`min(${costEntries.id}::text)`,
    type: costTypes.name,
    currency: costEntries.currency,
    amount: sql<string>`sum(${costEntries.amount})`,
    enteredBy: costEntries.enteredBy,
  };
  const [entered, voided] = await Promise.all([
    db
      .select({ ...base, at: sql<string>`max(${costEntries.createdAt})`, actorId: users.id, actorName: users.fullName })
      .from(costEntries)
      .innerJoin(costTypes, eq(costEntries.costTypeId, costTypes.id))
      .innerJoin(users, eq(costEntries.enteredBy, users.id))
      .where(mine)
      .groupBy(costTypes.name, costEntries.currency, costEntries.enteredBy, users.id, users.fullName, minute),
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
      .where(and(mine, sql`${costEntries.voidedAt} IS NOT NULL`))
      .groupBy(costTypes.name, costEntries.currency, costEntries.enteredBy, voider.id, voider.fullName, voidMinute),
  ]);
  const shown = (row: { enteredBy: string }) => !sight.ownOnly || row.enteredBy === sight.ownOnly;
  return [
    ...entered.map(
      (row): LentaLine => ({
        id: `c${row.id}`,
        at: new Date(row.at),
        actorId: row.actorId,
        actorName: row.actorName,
        icon: '💸',
        ...(shown(row)
          ? { key: 'cost', params: { type: row.type, amount: moneyWords(row.amount, row.currency) } }
          : { key: 'costHidden', params: { type: row.type } }),
      }),
    ),
    ...voided.map(
      (row): LentaLine => ({
        id: `cv${row.id}`,
        at: new Date(row.at),
        actorId: row.actorId,
        actorName: row.actorName,
        icon: '✖️',
        ...(shown(row)
          ? {
              key: 'costVoided',
              params: { type: row.type, amount: moneyWords(row.amount, row.currency) },
              note: row.reason ?? undefined,
            }
          : { key: 'costHiddenVoided', params: { type: row.type } }),
      }),
    ),
  ];
}
