import { and, sql, type SQL } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { clientTransactions } from '../../platform/db/schema';
import type { CompanyMoneySight } from '../finance/scope';
import { partnerSignedSql } from '../partners/ledger-sign';
import { staffPartnerSql } from '../partners/staff';
import { cashClientTxSql } from './cash-rules';

/**
 * «Kontragentlarga berilgan va kelgan pullar» on «Pul qayerga ketdi»
 * (docs/SARFLAR.md §10, his answers of 2026-12-22). This is money that
 * MOVED, never spending: a truck taken on credit is a cost the day it is
 * typed (the map above counts it), so the payment that settles it is not a
 * second one — his 4.2, and the reason nothing here is ever added to «Jami».
 *
 * The two cash columns are the cash flow's own `partnerOut` / `partnerIn`
 * rows; the balance is `/kontragentlar`'s (`partnerSignedSql`). A reader
 * without staff sight never learns a colleague's account, so those accounts
 * are out of the rows AND the totals for them — the page says so.
 */

const cents = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;

export interface PartnerMoneyRow {
  id: string;
  name: string;
  typeName: string;
  active: boolean;
  /** «Berildi»: what left our kassas to them in the period. */
  gaveUsd: number;
  /** «Keldi»: what came from them into our kassas in the period. */
  gotUsd: number;
  /** New spending they answered for in the period: the debt it raised. */
  chargedUsd: number;
  /** What our clients paid them directly in the period: never in our kassa. */
  offsetUsd: number;
  /** Today's balance over the whole ledger: + we owe them, − they owe us. */
  balanceUsd: number;
}

export interface PartnerMoney {
  rows: PartnerMoneyRow[];
  totals: { gaveUsd: number; gotUsd: number; chargedUsd: number; offsetUsd: number; owedByUs: number; owedToUs: number };
}

/** Everybody money moved with in the period, or whose account is open today. */
export async function partnerMoney(
  _sight: CompanyMoneySight,
  period: { from: string; to: string },
  opts: { seesStaff: boolean },
): Promise<PartnerMoney> {
  const within = sql`tx.tx_date BETWEEN ${period.from}::date AND ${period.to}::date`;
  const moved = (type: 'payment' | 'receipt' | 'charge' | 'offset') =>
    sql`coalesce(sum(tx.amount_usd) FILTER (WHERE tx.type = ${type} AND ${within}), 0)`;
  const list = (await db.execute(sql`
    SELECT partners.id, partners.name, partner_types.name AS type_name, partners.active,
           ${moved('payment')} AS gave, ${moved('receipt')} AS got,
           ${moved('charge')} AS charged, ${moved('offset')} AS offset_usd,
           sum(${partnerSignedSql('amount_usd', 'tx')}) AS balance
      FROM partners
      JOIN partner_types ON partner_types.id = partners.type_id
      JOIN partner_transactions tx ON tx.partner_id = partners.id AND tx.voided_at IS NULL
     WHERE ${opts.seesStaff ? sql`true` : sql`NOT ${staffPartnerSql()}`}
     GROUP BY partners.id, partner_types.id
     ORDER BY partners.name, partners.id`)) as unknown as Record<string, unknown>[];
  const rows = [...list]
    .map((r) => ({
      id: r.id as string,
      name: r.name as string,
      typeName: r.type_name as string,
      active: Boolean(r.active),
      gaveUsd: cents(r.gave),
      gotUsd: cents(r.got),
      chargedUsd: cents(r.charged),
      offsetUsd: cents(r.offset_usd),
      balanceUsd: cents(r.balance),
    }))
    .filter((r) => r.gaveUsd || r.gotUsd || r.chargedUsd || r.offsetUsd || r.balanceUsd)
    // The most money moved first; an account that only stands open after them.
    .sort(
      (a, b) =>
        b.gaveUsd + b.gotUsd + b.offsetUsd - (a.gaveUsd + a.gotUsd + a.offsetUsd) ||
        Math.abs(b.balanceUsd) - Math.abs(a.balanceUsd),
    );
  const sum = (pick: (row: PartnerMoneyRow) => number) => cents(rows.reduce((total, row) => total + pick(row), 0));
  return {
    rows,
    totals: {
      gaveUsd: sum((r) => r.gaveUsd),
      gotUsd: sum((r) => r.gotUsd),
      chargedUsd: sum((r) => r.chargedUsd),
      offsetUsd: sum((r) => r.offsetUsd),
      owedByUs: sum((r) => Math.max(0, r.balanceUsd)),
      owedToUs: sum((r) => Math.max(0, -r.balanceUsd)),
    },
  };
}

/** Which way one movement went; `direct` = a client paid the counterparty. */
export const PARTNER_DIRECTIONS = ['berildi', 'keldi', 'togridan'] as const;
export type PartnerDirection = (typeof PARTNER_DIRECTIONS)[number];
const DIRECTION_TYPE: Record<PartnerDirection, string> = { berildi: 'payment', keldi: 'receipt', togridan: 'offset' };
const TYPE_DIRECTION: Record<string, PartnerDirection> = { payment: 'berildi', receipt: 'keldi', offset: 'togridan' };

export function readPartnerDirection(raw: string | undefined): PartnerDirection | null {
  return (PARTNER_DIRECTIONS as readonly string[]).includes(raw ?? '') ? (raw as PartnerDirection) : null;
}

export interface PartnerMove {
  id: string;
  day: string;
  partnerId: string;
  partnerName: string;
  direction: PartnerDirection;
  amount: string;
  currency: string;
  usd: number;
  /** Null for a reader who may not name a kassa (`mayPickTill`). */
  accountName: string | null;
  /** The client whose money a direct payment was. */
  clientCode: string | null;
  note: string | null;
}

export const PARTNER_MOVES_PAGE = 50;

/** The movements behind the columns, newest first, over the same rows. */
export async function partnerMoves(
  _sight: CompanyMoneySight,
  period: { from: string; to: string },
  opts: { seesStaff: boolean; seesKassa: boolean; partnerId: string | null; direction: PartnerDirection | null },
  page: { limit: number; offset: number },
): Promise<{ rows: PartnerMove[]; total: number }> {
  const where: SQL[] = [
    sql`tx.voided_at IS NULL`,
    sql`tx.tx_date BETWEEN ${period.from}::date AND ${period.to}::date`,
    opts.direction ? sql`tx.type = ${DIRECTION_TYPE[opts.direction]}` : sql`tx.type IN ('payment', 'receipt', 'offset')`,
  ];
  if (!opts.seesStaff) where.push(sql`NOT ${staffPartnerSql()}`);
  if (opts.partnerId) where.push(sql`tx.partner_id = ${opts.partnerId}::uuid`);
  const from = sql`
      FROM partner_transactions tx
      JOIN partners ON partners.id = tx.partner_id
      JOIN partner_types ON partner_types.id = partners.type_id
     WHERE ${sql.join(where, sql` AND `)}`;
  const [list, counted] = await Promise.all([
    db.execute(sql`
      SELECT tx.id, tx.tx_date::text AS day, tx.partner_id, partners.name AS partner_name, tx.type,
             tx.amount, tx.currency, tx.amount_usd, tx.note,
             (SELECT ma.name FROM money_accounts ma WHERE ma.id = tx.account_id) AS account_name,
             (SELECT c.client_code FROM client_transactions ct JOIN clients c ON c.id = ct.client_id
               WHERE ct.id = tx.client_tx_id) AS client_code
      ${from}
     ORDER BY tx.tx_date DESC, tx.created_at DESC, tx.id
     LIMIT ${page.limit} OFFSET ${page.offset}`) as unknown as Promise<Record<string, unknown>[]>,
    db.execute(sql`SELECT count(*)::int AS n ${from}`) as unknown as Promise<{ n: number }[]>,
  ]);
  return {
    total: [...counted][0]?.n ?? 0,
    rows: [...list].map((r) => ({
      id: r.id as string,
      day: String(r.day).slice(0, 10),
      partnerId: r.partner_id as string,
      partnerName: r.partner_name as string,
      direction: TYPE_DIRECTION[r.type as string]!,
      amount: String(r.amount),
      currency: r.currency as string,
      usd: cents(r.amount_usd),
      accountName: opts.seesKassa ? ((r.account_name as string | null) ?? null) : null,
      clientCode: (r.client_code as string | null) ?? null,
      note: (r.note as string | null) || null,
    })),
  };
}

/**
 * «Mijozlardan keldi» in one line (his 4.1): the cash flow's own rows — a
 * payment that reached us — and what was handed back beside it.
 */
export async function clientMoneyIn(
  _sight: CompanyMoneySight,
  period: { from: string; to: string },
): Promise<{ usd: number; count: number; refundsUsd: number }> {
  const [row] = await db
    .select({
      usd: sql<string>`coalesce(sum(${clientTransactions.amountUsd}) FILTER (WHERE ${clientTransactions.type} = 'payment'), 0)`,
      count: sql<number>`(count(*) FILTER (WHERE ${clientTransactions.type} = 'payment'))::int`,
      refunds: sql<string>`coalesce(sum(${clientTransactions.amountUsd}) FILTER (WHERE ${clientTransactions.type} = 'refund'), 0)`,
    })
    .from(clientTransactions)
    .where(
      and(cashClientTxSql(), sql`${clientTransactions.txDate} BETWEEN ${period.from}::date AND ${period.to}::date`),
    );
  return { usd: cents(row?.usd), count: row?.count ?? 0, refundsUsd: cents(row?.refunds) };
}
