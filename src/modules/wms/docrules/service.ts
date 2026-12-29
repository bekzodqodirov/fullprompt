import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { tnvedDocRules } from '@/modules/platform/db/schema';
import { writeAudit, type AuditContext } from '@/modules/platform/audit/service';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { CalcError } from '../calc/service';
import { dirOf, docCode, docsForCode, isDocKind, type CodeDocs, type DocKind, type DocRule } from './rule';

/** The dictionary of papers by code (0176): its reads and its editing. */

let ready = false;

/** Are 0176's tables there? POOLED — never inside a transaction (#714); remembered only once «yes». */
export async function docRulesReady(): Promise<boolean> {
  if (ready) return true;
  const rows = (await db.execute(
    sql`SELECT to_regclass('public.tnved_doc_rules') IS NOT NULL AND to_regclass('public.batch_doc_checks') IS NOT NULL AS ok`,
  )) as unknown as { ok: boolean }[];
  ready = rows[0]?.ok === true;
  return ready;
}

type Stored = typeof tnvedDocRules.$inferSelect;

/** A stored row, or null for a kind this build does not know (a newer deploy's). */
function toRule(row: Stored): DocRule | null {
  if (!isDocKind(row.kind)) return null;
  return {
    id: row.id,
    kind: row.kind,
    codeFrom: row.codeFrom,
    codeTo: row.codeTo,
    partial: row.partial,
    goods: row.goods,
    condition: row.condition,
    act: row.act,
    actUrl: row.actUrl,
    actNote: row.actNote,
    codeSource: row.codeSource as DocRule['codeSource'],
    validFrom: row.validFrom,
    validTo: row.validTo,
    checked: row.checkedAt !== null,
  };
}

/** What each code asks for on a day. Keyed by the code as digits. */
export async function docsForCodes(codes: readonly string[], day = tashkentDay()): Promise<Map<string, CodeDocs>> {
  const wanted = [...new Set(codes.map(docCode).filter((c): c is string => c !== null))];
  if (wanted.length === 0 || !(await docRulesReady())) return new Map();
  // Six digits wide where the code has six: the neighbours are read with it.
  const spans = [...new Set(wanted.map((c) => c.slice(0, 6)))];
  const rows = await db
    .select()
    .from(tnvedDocRules)
    .where(
      and(
        eq(tnvedDocRules.active, true),
        sql`EXISTS (SELECT 1 FROM (VALUES ${sql.join(
          spans.map((s) => sql`(${s.padEnd(10, '0')}::text, ${s.padEnd(10, '9')}::text)`),
          sql`, `,
        )}) AS span(lo, hi) WHERE ${tnvedDocRules}.code_from <= span.hi AND ${tnvedDocRules}.code_to >= span.lo)`,
      ),
    )
    .orderBy(asc(tnvedDocRules.codeFrom), asc(tnvedDocRules.id));
  const rules = rows.map(toRule).filter((r): r is DocRule => r !== null);
  return new Map(wanted.map((code) => [code, docsForCode(rules, code, day)]));
}

export interface DocRuleListRow extends DocRule {
  active: boolean;
}
export const DOC_RULE_LIST_LIMIT = 60;

/** The dictionary screen: the rows touching the typed code. */
export async function listDocRules(kod: string): Promise<{ rows: DocRuleListRow[]; total: number; all: number }> {
  if (!(await docRulesReady())) return { rows: [], total: 0, all: 0 };
  const code = kod.replace(/\D/g, '');
  const where = code
    ? sql`${tnvedDocRules.codeFrom} <= ${code.padEnd(10, '9')} AND ${tnvedDocRules.codeTo} >= ${code.padEnd(10, '0')}`
    : sql`false`;
  const [rows, counts] = await Promise.all([
    db
      .select()
      .from(tnvedDocRules)
      .where(where)
      .orderBy(desc(tnvedDocRules.active), asc(tnvedDocRules.direction), asc(tnvedDocRules.codeFrom), asc(tnvedDocRules.id))
      .limit(DOC_RULE_LIST_LIMIT),
    db
      .select({ all: sql<number>`count(*)::int`, total: sql<number>`count(*) FILTER (WHERE ${where})::int` })
      .from(tnvedDocRules),
  ]);
  return {
    rows: rows.flatMap((row) => {
      const rule = toRule(row);
      return rule ? [{ ...rule, active: row.active }] : [];
    }),
    total: counts[0]?.total ?? 0,
    all: counts[0]?.all ?? 0,
  };
}

export interface DocRuleInput {
  kind: string;
  code: string;
  partial: boolean;
  goods: string;
  condition: string;
  act: string;
  actUrl: string;
}

/** A rule a person adds IS checked by that person. */
export async function addDocRule(input: DocRuleInput, ctx: AuditContext): Promise<void> {
  if (!isDocKind(input.kind)) throw new CalcError('doc_kind');
  const code = docCode(input.code);
  if (code === null) throw new CalcError('doc_code');
  const act = input.act.trim();
  if (act === '') throw new CalcError('lgota_act');
  const url = input.actUrl.trim() || null;
  // Drawn as a link: http(s) or nothing, never `javascript:`.
  if (url !== null && !/^https?:\/\//i.test(url)) throw new CalcError('lgota_url');
  if (!(await docRulesReady())) throw new CalcError('server_behind');
  const values = {
    direction: dirOf(input.kind),
    kind: input.kind as DocKind,
    codeFrom: code.padEnd(10, '0'),
    codeTo: code.padEnd(10, '9'),
    partial: input.partial,
    goods: input.goods.trim() || null,
    condition: input.condition.trim() || null,
    act,
    actUrl: url,
  };
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(tnvedDocRules)
      .values({ ...values, codeSource: 'act', enteredBy: ctx.actorId, checkedBy: ctx.actorId, checkedAt: ctx.actorId ? new Date() : null })
      .returning({ id: tnvedDocRules.id });
    await writeAudit(tx, ctx, { entityType: 'tnved_doc_rule', entityId: row!.id, action: 'create', after: values });
  });
}

/** «✓ Tekshirdim» or off / on. A row is never rewritten: a wrong one is turned off and the right one added. */
export async function markDocRule(id: string, change: 'check' | 'on' | 'off', ctx: AuditContext): Promise<void> {
  if (!(await docRulesReady())) throw new CalcError('server_behind');
  await db.transaction(async (tx) => {
    const done = await tx
      .update(tnvedDocRules)
      .set(change === 'check' ? { checkedBy: ctx.actorId, checkedAt: new Date() } : { active: change === 'on' })
      .where(eq(tnvedDocRules.id, id))
      .returning({ id: tnvedDocRules.id });
    if (done.length === 0) throw new CalcError('doc_gone');
    await writeAudit(tx, ctx, {
      entityType: 'tnved_doc_rule',
      entityId: id,
      action: 'update',
      after: change === 'check' ? { checked: true } : { active: change === 'on' },
    });
  });
}
