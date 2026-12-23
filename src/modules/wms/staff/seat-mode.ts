import { sql, type SQL } from 'drizzle-orm';
import { db, type Db } from '../../platform/db/client';
import { AGENT_SEAT_KEY, agentSeatUserId } from '../../platform/settings/agent-seat';
import {
  AGENT_OWNERSHIP_MODES,
  AGENT_SEAT_PAY,
  SETTING_DEFAULTS,
  type AgentOwnershipMode,
} from '../../platform/settings/service';

/**
 * WHOSE the AI's clients and cargo are — the ONE home (his 31 c; stage 5 P5 «Egalik», stage 9 P3).
 *
 * The AI's seat is an ordinary user row, so every client it wins is «its» client and every prixod of theirs carries
 * its stamp. Three choices of `agent_won_ownership` say what that means:
 *
 *  - `seller` (shipped): the seat counts like any seller. Nothing here changes a figure.
 *  - `company`: the stamp and the client card stay the seat's (a record of who brought it), and the PAY and the
 *    RANKING leave it out — it takes no KPI, no place, no medal. Reports keep its row under its own name.
 *  - `handover`: `company`, plus the client passes to a named person at the first confirmed prixod (`handover.ts`).
 *
 * `agent_seat_pay = 'shown'` is the narrower choice (stage 9, C11 Q1): the seat keeps its place everywhere and its KPI
 * is counted and drawn, but never paid.
 *
 * READERS, never writers: a stamp is a fact of the day the cargo came (his 2a of 2026-09-29), so changing the choice
 * never rewrites one — it changes what the unpaid months read as from that moment, and a month already paid stays
 * paid (`kpi_payouts` is never touched). Every caller that PAYS or RANKS from `stampedCargo` asks this file; the list
 * is counted by `tests/unit/seat-mode-wire.test.ts`.
 *
 * Read on the handle it is given (#714: the KPI readers run inside a budgeted transaction).
 */

/** Whatever runs a statement: the pool, a transaction, or the KPI's budgeted handle. */
type Reader = Pick<Db, 'execute'>;

export interface SeatCounting {
  /** The AI's seat, or null while nobody is named — then no choice below means anything. */
  seatId: string | null;
  ownership: AgentOwnershipMode;
  pay: (typeof AGENT_SEAT_PAY)[number];
}

/** A stored value that is no choice reads as the shipped one: today's behaviour, never a silent exclusion. */
function choiceOf<T extends string>(raw: string | undefined, allowed: readonly T[], fallback: T): T {
  return allowed.find((one) => one === raw) ?? fallback;
}

export async function seatCounting(handle: Reader = db): Promise<SeatCounting> {
  const seatId = await agentSeatUserId(handle);
  const rows = (await handle.execute(sql`
    SELECT key, value #>> '{}' AS v FROM settings WHERE key IN ('agent_won_ownership', 'agent_seat_pay')
  `)) as unknown as { key: string; v: string | null }[];
  const stored = new Map([...rows].map((row) => [row.key, row.v ?? undefined]));
  return {
    seatId,
    ownership: choiceOf(stored.get('agent_won_ownership'), AGENT_OWNERSHIP_MODES, SETTING_DEFAULTS.agent_won_ownership),
    pay: choiceOf(stored.get('agent_seat_pay'), AGENT_SEAT_PAY, SETTING_DEFAULTS.agent_seat_pay),
  };
}

/** Whose cargo the ranking and the payable list leave out: the seat under `company` / `handover`, else nobody. */
export function seatLeftOutOf(counting: SeatCounting): string | null {
  return counting.ownership === 'seller' ? null : counting.seatId;
}

/** `seatLeftOutOf`, read. */
export async function seatLeftOut(handle: Reader = db): Promise<string | null> {
  return seatLeftOutOf(await seatCounting(handle));
}

/** May this person's KPI be paid at all: false for the seat under `company` / `handover`, and under `shown`. */
export function kpiPayableTo(counting: SeatCounting, userId: string): boolean {
  if (counting.seatId === null || counting.seatId !== userId.toLowerCase()) return true;
  return counting.ownership === 'seller' && counting.pay === 'pay';
}

/**
 * The same rule for a statement: «this seller column is not a seat the company owns». TRUE for every row under
 * `seller`, with no seat named, and for a NULL column (nobody's cargo is not the AI's).
 */
export function seatExcludedSql(sellerColumn: SQL): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM settings seat_s, settings seat_m
     WHERE seat_s.key = ${AGENT_SEAT_KEY} AND lower(seat_s.value #>> '{}') = ${sellerColumn}::text
       AND seat_m.key = 'agent_won_ownership' AND seat_m.value #>> '{}' IN ('company', 'handover'))`;
}
