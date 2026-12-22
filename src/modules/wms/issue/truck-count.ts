import { continues, typedNumber } from './counter-state';

/**
 * The keeper's count of an arriving truck (docs/YUK-BERISH.md §5) — pure. A
 * number here is «how many of what is still ABOARD came off now»; the count
 * door's own number is the lot's total, phone scans included, so the press
 * posts the two added up.
 */
export interface TruckLot {
  lotId: string;
  /** «GS777-A» — a marking first where the cargo has one. */
  label: string;
  /** The client code under a marking. */
  sub: string | null;
  zh: string;
  ru: string | null;
  departed: number;
  arrived: number;
  awaiting: number;
}

export interface TruckCrate {
  crateId: string;
  code: string;
  n: number;
}

/** A press of one line that went out and has no answer yet — sent again exactly as it was. */
export interface SentCount {
  target: number;
  seen: number;
  pressId: string;
  n: number;
}

/**
 * One line of the draft. `base` is «qabul qilingan» as it stood when the number
 * was typed: the number is «2 more than THAT». Added to whatever the page says
 * later, a press whose answer was lost landed its two cartons a second time —
 * the page had refreshed under the number (review KEEP-1).
 */
export interface DraftLine {
  text: string;
  base: number;
  sent?: SentCount;
}

export interface TruckDraft {
  lines: Record<string, DraftLine>;
  crates: string[];
  /** Something landed and the truck's «that was all» has not been said yet. */
  finishOwed: boolean;
}
export const EMPTY_DRAFT: TruckDraft = { lines: {}, crates: [], finishOwed: false };

/** What this phone kept, whoever wrote it — a value of another shape is nothing kept. */
export function readTruckDraft(raw: string | null): TruckDraft {
  try {
    const kept = JSON.parse(raw ?? 'null') as Partial<TruckDraft> | null;
    if (!kept || typeof kept !== 'object') return EMPTY_DRAFT;
    const lines = Object.entries(kept.lines ?? {}).filter(
      ([, line]) => typeof line?.text === 'string' && typeof line.base === 'number',
    );
    return {
      lines: Object.fromEntries(lines),
      crates: Array.isArray(kept.crates) ? kept.crates.filter((id): id is string => typeof id === 'string') : [],
      finishOwed: kept.finishOwed === true,
    };
  } catch {
    return EMPTY_DRAFT;
  }
}

export type CountProblem = 'not_a_number' | 'over';

export type LineState =
  | { kind: 'empty' }
  /** Somebody counted this lot after the number was typed: it is asked again, never added up. */
  | { kind: 'moved'; text: string }
  | { kind: 'sent'; sent: SentCount }
  | { kind: 'typed'; text: string; n: number; short: number; problem: CountProblem | null };

export function lineState(lot: Pick<TruckLot, 'arrived' | 'awaiting'>, line: DraftLine | undefined): LineState {
  if (!line) return { kind: 'empty' };
  if (line.sent) return { kind: 'sent', sent: line.sent };
  if (line.text.trim() === '') return { kind: 'empty' };
  if (line.base !== lot.arrived) return { kind: 'moved', text: line.text };
  const n = typedNumber(line.text);
  return {
    kind: 'typed',
    text: line.text,
    n: n ?? 0,
    short: Math.max(0, lot.awaiting - (n ?? 0)),
    problem: n === null ? 'not_a_number' : n > lot.awaiting ? 'over' : null,
  };
}

/** A number typed: «this many more than what is accepted NOW» — the base goes with it, and stays while the number goes on. */
export function typeLine(line: DraftLine | undefined, lot: Pick<TruckLot, 'arrived'>, text: string): DraftLine {
  return { text, base: line && line.text.trim() !== '' && continues(line.text, text) ? line.base : lot.arrived };
}

/** A press of this lot that was answered since the page was read, and when. */
export interface Told {
  arrived: number;
  at: number;
}

/**
 * The truck as this phone knows it: the page's own numbers, and over them what
 * the server answered line by line since the page was read. A run answers sixty
 * lots and the page is read again once, at its end — a number typed in between
 * was measured against «qabul qilingan» of an hour ago and thrown away when the
 * fresh page came. Both clocks are the server's.
 */
export function toldLots(lots: readonly TruckLot[], told: Readonly<Record<string, Told>>, readAt: number): TruckLot[] {
  return lots.map((lot) => {
    const row = told[lot.lotId];
    if (!row || row.at <= readAt) return lot;
    return { ...lot, arrived: row.arrived, awaiting: Math.max(0, lot.awaiting - (row.arrived - lot.arrived)) };
  });
}

export interface CountedLot {
  lot: TruckLot;
  n: number;
  /** Cartons of it that stay aboard after this press. */
  short: number;
}

/** The lines with a good number on them, shortest first — what the one confirm must name (judge K7). */
export function countedLots(lots: readonly TruckLot[], lines: Readonly<Record<string, DraftLine>>): CountedLot[] {
  return lots
    .flatMap((lot): CountedLot[] => {
      const state = lineState(lot, lines[lot.lotId]);
      return state.kind === 'typed' && !state.problem && state.n > 0 ? [{ lot, n: state.n, short: state.short }] : [];
    })
    .sort((a, b) => b.short - a.short || a.lot.label.localeCompare(b.lot.label));
}

export const sentOf = (counted: CountedLot, pressId: string): SentCount => ({
  target: counted.lot.arrived + counted.n,
  seen: counted.lot.arrived,
  pressId,
  n: counted.n,
});
