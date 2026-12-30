import { sql, type SQL } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { likeNeedle } from '../search/query';
import { codeMatchSql } from '../customs/import-stats-sql';
import { normalizeName } from '../customs/import-parse';
import { oldestUsableDate, refStanding, type InvoiceRef, type RefStanding } from './invoice-ref';

/**
 * «Baza» on an invoice row (docs/FURA-INVOYSI.md): the declarations of the
 * row's code whose value is the NEAREST to the value a person typed (the
 * owner, 2026-12-29 — «tovar qiymatini kirgizganda shu qiymat yoki eng yaqin
 * qiymatdagi GTDlar ro'yxati»). A reference is picked for the real price; this
 * module never proposes a price.
 */
export interface RefCandidate extends InvoiceRef {
  id: string;
  country: string | null;
  /** The declaration's value on the basis compared: per `per`, in dollars. */
  value: number;
  /** Ours on the same basis. */
  ours: number;
  per: 'unit' | 'kg';
  /** What ONE unit weighs in the base (its column N) and on our row, kg. */
  unitKg: number | null;
  oursKg: number | null;
  /** The index fits: one unit there weighs what one of ours does, within `INDEX_BAND`. Null on a row priced per kilo. */
  indexFits: boolean | null;
  standing: RefStanding;
}

export interface RefSearch {
  code: string;
  unit: string;
  quantity: number;
  netto: number;
  price: number;
  name: string;
  /** Part of a declaration's number or a good's name. */
  q: string;
  /** Also the declarations that would expire on the road. */
  old: boolean;
}

export interface RefAnswer {
  rows: RefCandidate[];
  /** The code's declarations that would expire on the road and were left out. */
  expired: number;
  /** The unit most of the code's declarations are counted in, in the invoice's words, when it is not the row's own. */
  baseUnit: string | null;
  /** The code stands in the base, but only in files read before columns F and G were kept. */
  unnumbered: boolean;
}

/** The invoice's unit in the base's words; a unit the base does not price is compared per kilo. */
const BASE_UNIT: Record<string, string> = { шт: 'dona', кг: 'kg', пара: 'juft', м2: 'm2', м3: 'm3', л: 'litr' };
export const REF_ROWS = 50;
/**
 * «Index» is his word for column N, the weight of ONE unit. A declaration
 * fits our good when its index is within a quarter of ours — the band the
 * baza statistics already use for «goods of our weight».
 */
export const INDEX_BAND = 0.25;

/**
 * What one unit of a declaration's good weighs, for every row and not only
 * the ones whose own cell was read.
 *
 * A base imported before the header «Вес за.ед. из.» was known holds no
 * index at all, and the owner saw «?» beside every declaration (2026-12-30).
 * The row still says it: value ÷ price is how many units the line holds, and
 * netto ÷ that is one unit's weight. Measured on his real quarter the two
 * agree within 5 % on 292 784 of the 292 957 rows that state it.
 */
function unitKgSql(row: SQL): SQL {
  return sql`coalesce(nullif(${row}.weight_per_unit_kg, 0),
    nullif(round(${row}.netto_kg * ${row}.price_per_unit_usd / nullif(${row}.customs_value_usd, 0), 4), 0))`;
}

export async function findRefs(input: RefSearch, today: string): Promise<RefAnswer> {
  const unit = BASE_UNIT[input.unit] ?? 'kg';
  const perKg = input.netto > 0 ? (input.price * input.quantity) / input.netto : null;
  const oursKg = input.netto > 0 && input.quantity > 0 ? input.netto / input.quantity : null;
  const needle = likeNeedle(input.q.trim());
  const ours = (alias: string) => sql`(${sql.raw(alias)}.unit = ${unit})`;
  const rows = (await db.execute(sql`
    WITH priced AS (
      SELECT r.id::text AS id, r.declaration_no, r.item_no, r.declared_at::text AS declared_at, r.name, r.unit,
             r.origin_country, r.price_per_unit_usd::float8 AS price, ${unitKgSql(sql`r`)}::float8 AS unit_kg,
             ${ours('r')} AS same_unit,
             CASE WHEN ${ours('r')} AND ${unit} <> 'kg' AND ${oursKg}::float8 IS NOT NULL
                  THEN coalesce(abs(${unitKgSql(sql`r`)}::float8 / ${oursKg}::float8 - 1) <= ${INDEX_BAND}::float8, false) END AS index_fits,
             CASE WHEN ${ours('r')} THEN r.price_per_unit_usd::float8
                  WHEN r.unit = 'kg' THEN r.price_per_unit_usd::float8
                  WHEN r.netto_kg > 0 THEN (r.customs_value_usd / r.netto_kg)::float8 END AS value,
             CASE WHEN ${ours('r')} THEN ${input.price}::float8 ELSE ${perKg}::float8 END AS ours,
             (r.declared_at IS NOT NULL AND r.declared_at >= ${oldestUsableDate(today)}::date) AS usable,
             word_similarity(${normalizeName(input.name)}, r.name_norm) AS sim
        FROM customs_import_rows r
       WHERE r.batch_id IN (SELECT id FROM customs_import_batches WHERE status = 'ready')
         AND ${codeMatchSql(sql`r`, input.code)}
         ${input.q.trim() ? sql`AND (r.declaration_no ILIKE ${needle} OR r.name ILIKE ${needle})` : sql``}
    ), numbered AS (
      -- Two quarters' files may hold one declaration twice.
      SELECT DISTINCT ON (declaration_no, item_no) * FROM priced
       WHERE declaration_no IS NOT NULL
       ORDER BY declaration_no, item_no, declared_at DESC NULLS LAST, id DESC
    )
    SELECT n.*, (SELECT count(*)::int FROM numbered x WHERE NOT x.usable) AS expired,
           (SELECT count(*)::int FROM priced) AS total,
           (SELECT mode() WITHIN GROUP (ORDER BY unit) FROM priced) AS base_unit
      FROM (SELECT 1) one
      LEFT JOIN LATERAL (
        SELECT * FROM numbered
         WHERE (usable OR ${input.old}) AND value > 0 AND ours > 0
         -- His rule: outside the kilo codes the declaration's index (N) must be ours, and among those the
         -- value per unit (J) decides — equal first, then the nearest. A line in another unit is comparable
         -- only per kilo and comes last.
         ORDER BY same_unit DESC, index_fits DESC NULLS LAST, round(abs(ln(value / ours))::numeric, 3),
                  abs(ln(nullif(unit_kg, 0) / ${oursKg}::float8)) NULLS LAST,
                  sim DESC, declared_at DESC NULLS LAST, id
         LIMIT ${REF_ROWS}
      ) n ON true
  `)) as unknown as {
    id: string | null; declaration_no: string; item_no: string | null; declared_at: string | null; name: string;
    unit: string; origin_country: string | null; price: number; unit_kg: number | null; index_fits: boolean | null; same_unit: boolean; value: number; ours: number;
    expired: number; total: number; base_unit: string | null;
  }[];
  const found = rows.filter((r): r is typeof r & { id: string } => r.id !== null);
  const expired = rows[0]?.expired ?? 0;
  const counted = rows[0]?.base_unit ?? unit;
  return {
    rows: found.map((r) => ({
      id: r.id,
      declaration: r.declaration_no,
      item: r.item_no,
      declaredAt: r.declared_at,
      name: r.name,
      unit: r.unit,
      priceUsd: r.price,
      country: r.origin_country,
      value: r.value,
      ours: r.ours,
      per: r.same_unit && unit !== 'kg' ? 'unit' : 'kg',
      unitKg: r.same_unit && unit !== 'kg' ? r.unit_kg : null,
      oursKg,
      indexFits: r.index_fits,
      standing: refStanding(r.declared_at, today),
    })),
    expired,
    baseUnit: counted === unit ? null : (Object.entries(BASE_UNIT).find(([, u]) => u === counted)?.[0] ?? null),
    unnumbered: found.length === 0 && expired === 0 && (rows[0]?.total ?? 0) > 0 && input.q.trim() === '',
  };
}

/** The picked rows, read again from the FILE — the browser names a row and never its words. */
export async function refsById(ids: readonly string[]): Promise<Map<string, InvoiceRef>> {
  const clean = [...new Set(ids)].filter((id) => /^\d{1,18}$/.test(id));
  if (clean.length === 0) return new Map();
  const rows = (await db.execute(sql`
    SELECT r.id::text AS id, r.declaration_no, r.item_no, r.declared_at::text AS declared_at, r.name, r.unit,
           r.price_per_unit_usd::float8 AS price
      FROM customs_import_rows r JOIN customs_import_batches b ON b.id = r.batch_id AND b.status = 'ready'
     WHERE r.declaration_no IS NOT NULL
       AND r.id IN (${sql.join(clean.map((id) => sql`${id}::bigint`), sql`, `)})
  `)) as unknown as {
    id: string; declaration_no: string; item_no: string | null; declared_at: string | null; name: string; unit: string; price: number;
  }[];
  return new Map(
    rows.map((r) => [
      r.id,
      { declaration: r.declaration_no, item: r.item_no, declaredAt: r.declared_at, name: r.name, unit: r.unit, priceUsd: r.price },
    ]),
  );
}
