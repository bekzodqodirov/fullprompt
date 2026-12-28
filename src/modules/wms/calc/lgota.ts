import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { calcLgotas } from '@/modules/platform/db/schema';
import { diffFields, writeAudit, type AuditContext } from '@/modules/platform/audit/service';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { CalcError } from './service';
import { lgotasForCode, lgotaState, type LgotaRow, type LgotaView } from './lgota-rule';

/**
 * The dictionary of lowered duties (0173): its reads and its own editing.
 *
 * Nothing here ever lowers a duty by itself. An act's row can depend on who
 * imports and on papers this system does not hold, so the calculation SHOWS
 * it and a person's press applies it (lgota-apply.ts).
 */

let ready = false;

/** Is 0173's table there? POOLED — never asked inside a transaction (#714);
 * remembered only once it is «yes», the house shape (taxrefund-ready.ts). */
export async function lgotasReady(): Promise<boolean> {
  if (ready) return true;
  const rows = (await db.execute(
    sql`SELECT to_regclass('public.calc_lgotas') IS NOT NULL AS ok`,
  )) as unknown as { ok: boolean }[];
  ready = rows[0]?.ok === true;
  return ready;
}

type StoredLgota = typeof calcLgotas.$inferSelect;

export const toRow = (row: StoredLgota): LgotaRow => ({
  id: row.id,
  codePrefix: row.codePrefix,
  exceptPrefixes: row.exceptPrefixes,
  dutyPct: row.dutyPct === null ? null : Number(row.dutyPct),
  vatFree: row.vatFree,
  goods: row.goods,
  condition: row.condition,
  act: row.act,
  actUrl: row.actUrl,
  validFrom: row.validFrom,
  validTo: row.validTo,
  checked: row.checkedAt !== null,
});

/** The rows that speak about each code on a day, best first. */
export async function lgotasForCodes(
  codes: readonly string[],
  day: string,
): Promise<Map<string, LgotaView[]>> {
  const wanted = [...new Set(codes.map((code) => code.trim()).filter((code) => code !== ''))];
  if (wanted.length === 0 || !(await lgotasReady())) return new Map();
  // Every prefix of every code, so the index answers and one statement serves
  // the whole request.
  const prefixes = new Set<string>();
  for (const code of wanted) {
    for (let length = 2; length <= Math.min(10, code.length); length += 1) prefixes.add(code.slice(0, length));
  }
  if (prefixes.size === 0) return new Map();
  const rows = await db
    .select()
    .from(calcLgotas)
    .where(and(eq(calcLgotas.active, true), inArray(calcLgotas.codePrefix, [...prefixes])));
  const list = rows.map(toRow);
  return new Map(wanted.map((code) => [code, lgotasForCode(list, code, day)]));
}

export interface LgotaListRow extends LgotaRow {
  active: boolean;
  state: LgotaView['state'] | null;
}

export const LGOTA_LIST_LIMIT = 60;

/** The dictionary screen: rows covering (or inside) the typed code, the
 * unchecked first; with no code, what is still in force. */
export async function listLgotas(kod: string): Promise<{ rows: LgotaListRow[]; total: number; unchecked: number }> {
  if (!(await lgotasReady())) return { rows: [], total: 0, unchecked: 0 };
  const day = tashkentDay();
  const code = kod.replace(/\D/g, '');
  const where = code
    ? sql`(${calcLgotas.codePrefix} LIKE ${`${code}%`} OR ${code} LIKE ${calcLgotas.codePrefix} || '%')`
    : undefined;
  const [rows, counts] = await Promise.all([
    db
      .select()
      .from(calcLgotas)
      .where(where)
      .orderBy(
        desc(calcLgotas.active),
        sql`(${calcLgotas.validTo} IS NOT NULL AND ${calcLgotas.validTo} < ${day}::date)`,
        sql`(${calcLgotas.checkedAt} IS NOT NULL)`,
        asc(calcLgotas.codePrefix),
        asc(calcLgotas.id),
      )
      .limit(LGOTA_LIST_LIMIT),
    db
      .select({
        total: sql<number>`count(*)::int`,
        unchecked: sql<number>`count(*) FILTER (WHERE ${calcLgotas.active} AND ${calcLgotas.checkedAt} IS NULL)::int`,
      })
      .from(calcLgotas)
      .where(where),
  ]);
  return {
    rows: rows.map((row) => ({ ...toRow(row), active: row.active, state: lgotaState(row, day) })),
    total: counts[0]?.total ?? 0,
    unchecked: counts[0]?.unchecked ?? 0,
  };
}

export interface LgotaInput {
  codePrefix: string;
  exceptPrefixes: string[];
  dutyPct: number | null;
  vatFree: boolean;
  goods: string | null;
  condition: string | null;
  act: string;
  actUrl: string | null;
  validFrom: string;
  validTo: string | null;
}

const PREFIX = /^\d{2,10}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (day: string) => {
  if (!DAY.test(day)) return false;
  const at = new Date(`${day}T00:00:00Z`);
  // V8 rolls 2026-02-30 into March; postgres refuses it as a white page.
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === day;
};

function lgotaValues(input: LgotaInput) {
  const act = input.act.trim();
  const url = input.actUrl?.trim() || null;
  if (!PREFIX.test(input.codePrefix)) throw new CalcError('lgota_code');
  if (input.exceptPrefixes.some((p) => !PREFIX.test(p) || !p.startsWith(input.codePrefix) || p === input.codePrefix)) {
    throw new CalcError('lgota_except');
  }
  if (input.dutyPct === null && !input.vatFree) throw new CalcError('lgota_empty');
  if (input.dutyPct !== null && !(input.dutyPct >= 0 && input.dutyPct <= 100)) throw new CalcError('rate_range');
  if (act === '') throw new CalcError('lgota_act');
  // Drawn as a link on two screens: http(s) or nothing, never `javascript:`.
  if (url !== null && !/^https?:\/\//i.test(url)) throw new CalcError('lgota_url');
  if (!realDay(input.validFrom) || (input.validTo !== null && !realDay(input.validTo))) {
    throw new CalcError('lgota_dates');
  }
  if (input.validTo !== null && input.validTo < input.validFrom) throw new CalcError('lgota_dates');
  return {
    codePrefix: input.codePrefix,
    exceptPrefixes: input.exceptPrefixes,
    dutyPct: input.dutyPct === null ? null : input.dutyPct.toFixed(3),
    vatFree: input.vatFree,
    goods: input.goods?.trim() || null,
    condition: input.condition?.trim() || null,
    act,
    actUrl: url,
    validFrom: input.validFrom,
    validTo: input.validTo,
  };
}

/** Add or correct a row. A row a person typed IS checked by that person. */
export async function saveLgota(id: string | null, input: LgotaInput, ctx: AuditContext): Promise<string> {
  const values = lgotaValues(input);
  if (!(await lgotasReady())) throw new CalcError('server_behind');
  const checked = { checkedBy: ctx.actorId, checkedAt: ctx.actorId ? new Date() : null };
  return db.transaction(async (tx) => {
    if (id === null) {
      const [row] = await tx
        .insert(calcLgotas)
        .values({ ...values, ...checked, enteredBy: ctx.actorId })
        .returning({ id: calcLgotas.id });
      await writeAudit(tx, ctx, { entityType: 'calc_lgota', entityId: row!.id, action: 'create', after: values });
      return row!.id;
    }
    const [before] = await tx.select().from(calcLgotas).where(eq(calcLgotas.id, id)).for('update');
    if (!before) throw new CalcError('lgota_gone');
    await tx.update(calcLgotas).set({ ...values, ...checked }).where(eq(calcLgotas.id, id));
    const diff = diffFields(before as Record<string, unknown>, values);
    await writeAudit(tx, ctx, {
      entityType: 'calc_lgota',
      entityId: id,
      action: 'update',
      before: diff?.before ?? {},
      after: { ...(diff?.after ?? {}), checked: true },
    });
    return id;
  });
}

/** «✓ Tekshirdim» — the act was opened and the row agrees with it. */
export async function checkLgota(id: string, ctx: AuditContext) {
  await db.transaction(async (tx) => {
    const done = await tx
      .update(calcLgotas)
      .set({ checkedBy: ctx.actorId, checkedAt: new Date() })
      .where(eq(calcLgotas.id, id))
      .returning({ id: calcLgotas.id });
    if (done.length === 0) throw new CalcError('lgota_gone');
    await writeAudit(tx, ctx, { entityType: 'calc_lgota', entityId: id, action: 'update', after: { checked: true } });
  });
}

/** Off = no calculation offers it; the row and its history stay. */
export async function setLgotaActive(id: string, active: boolean, ctx: AuditContext) {
  await db.transaction(async (tx) => {
    const done = await tx
      .update(calcLgotas)
      .set({ active })
      .where(eq(calcLgotas.id, id))
      .returning({ id: calcLgotas.id });
    if (done.length === 0) throw new CalcError('lgota_gone');
    await writeAudit(tx, ctx, {
      entityType: 'calc_lgota',
      entityId: id,
      action: 'update',
      before: { active: !active },
      after: { active },
    });
  });
}
