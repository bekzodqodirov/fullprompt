import { foldPlate } from '../../platform/text/truck-name';
import type { IssueParty, PartyLine } from './party';

/**
 * The counter screen's arithmetic (docs/YUK-BERISH.md §3) — pure and
 * client-safe, so what the bar counts, what a scan adds and what the press
 * posts are proved over literals (#166) and not over a browser.
 */

export interface Typed {
  /**
   * `lineKey` → the text in its box, a string: «4 5» is not 45. ABSENT = nobody
   * typed there, and the number is whatever the scanner has read.
   */
  counts: Readonly<Record<string, string>>;
  /** `lineKey` → cartons the scanner read on that line, by code. */
  scans: Readonly<Record<string, readonly ScannedBox[]>>;
  /**
   * `lineKey` → «{n} ta bor» as it stood when the number was begun. Eight typed
   * over twenty, the phone asleep, a colleague hands those very eight out: over
   * the twelve that are left the same «8» would go out a second time, and the
   * server, told «I saw twelve», had nothing to refuse.
   */
  base: Readonly<Record<string, number>>;
}

/** What the arithmetic needs of a line: which one, and how many stand there now. */
type Shelf = Pick<PartyLine, 'key' | 'n'>;

export interface ScannedBox {
  id: string;
  code: string;
  /** The books say it already left (a bare count took it): counted, never named. */
  out: boolean;
}

export const NOTHING_TYPED: Typed = { counts: {}, scans: {}, base: {} };

/** A typed number, or null for a box that holds no whole number. */
export function typedNumber(text: string | undefined): number | null {
  const trimmed = (text ?? '').trim();
  if (trimmed === '') return 0;
  return /^\d{1,6}$/.test(trimmed) ? Number(trimmed) : null;
}

/**
 * How many cartons of this line go out: the typed number, or what the scanner
 * has read where nobody typed. NEVER the sum (judge K8): a keeper types 450
 * and scans three to be sure, or types 45 and then scans those very 45 — a
 * scan raises a typed number only once it is past it (`addScan`).
 */
export function lineCount(typed: Typed, key: string): number | null {
  const text = typed.counts[key];
  return text === undefined ? (typed.scans[key]?.length ?? 0) : typedNumber(text);
}

/** What the box shows: the text typed, else the scanner's number. */
export function lineText(typed: Typed, key: string): string {
  return typed.counts[key] ?? (typed.scans[key]?.length ? String(typed.scans[key]!.length) : '');
}

/** `moved` = some of this lot left while the number stood here: is it still these cartons? */
export type LineProblem = 'not_a_number' | 'too_many' | 'moved';

export function lineProblem(typed: Typed, line: Shelf): LineProblem | null {
  const n = lineCount(typed, line.key);
  if (n === null) return 'not_a_number';
  if (n > line.n) return 'too_many';
  return n > 0 && seenOver(typed, line) > line.n ? 'moved' : null;
}

/** The shelf the number is about. A lot that GREW since is no question: there is only more of it. */
function seenOver(typed: Typed, line: Shelf): number {
  return Math.max(line.n, typed.base[line.key] ?? line.n);
}

/** «N ta — to'g'ri»: the keeper looked at the smaller shelf and the number stands. */
export function keepCount(typed: Typed, line: Shelf): Typed {
  return { ...typed, base: { ...typed.base, [line.key]: line.n } };
}

/** Put these lines at their full number — «Hammasi» of a line, a crate, a code, a truck. */
export function fillLines(typed: Typed, lines: readonly Shelf[]): Typed {
  return {
    ...typed,
    counts: { ...typed.counts, ...Object.fromEntries(lines.map((line) => [line.key, String(line.n)])) },
    base: { ...typed.base, ...Object.fromEntries(lines.map((line) => [line.key, line.n])) },
  };
}

/** …and back to nothing: the same button pressed again. Scans of those lines go with it. */
export function clearLines(typed: Typed, lines: readonly Pick<PartyLine, 'key'>[]): Typed {
  const keys = new Set(lines.map((line) => line.key));
  const keep = <T>(map: Readonly<Record<string, T>>) =>
    Object.fromEntries(Object.entries(map).filter(([key]) => !keys.has(key)));
  return { counts: keep(typed.counts), scans: keep(typed.scans), base: keep(typed.base) };
}

export function allFilled(typed: Typed, lines: readonly Shelf[]): boolean {
  return lines.length > 0 && lines.every((line) => lineCount(typed, line.key) === line.n);
}

/**
 * A number typed. The scans stay whatever it is — «1» is on the way to «12»,
 * and a scan forgotten between two keystrokes is a carton nobody can name; the
 * PRESS decides what they are worth (`namedBoxes`). An emptied box is nothing
 * at all, its scans included.
 */
export function typeCount(typed: Typed, line: Shelf, text: string): Typed {
  if (text.trim() === '') return clearLines(typed, [line]);
  const begun = continues(typed.counts[line.key], text) ? typed.base[line.key] : undefined;
  return {
    ...typed,
    counts: { ...typed.counts, [line.key]: text },
    base: { ...typed.base, [line.key]: begun ?? line.n },
  };
}

/**
 * «4» → «45» is ONE number being typed, and the shelf it is about is the one it
 * was begun over — a list refreshed between two keystrokes answers nothing. A
 * number typed in the PLACE of another was typed at the shelf drawn now.
 */
export function continues(before: string | undefined, text: string): boolean {
  return before !== undefined && (text.startsWith(before) || before.startsWith(text));
}

export function addScan(typed: Typed, line: Shelf, box: ScannedBox): { typed: Typed; repeated: boolean } {
  const { key } = line;
  const scanned = typed.scans[key] ?? [];
  if (scanned.some((seen) => seen.code === box.code)) return { typed, repeated: true };
  const n = typedNumber(typed.counts[key]);
  // A number typed BELOW what was read corrected the scanner: some of those
  // cartons are not going, and nobody can say which. This one is in the hand.
  const corrected = typed.counts[key] !== undefined && n !== null && n < scanned.length;
  const scans = corrected ? [box] : [...scanned, box];
  const counts = { ...typed.counts };
  if (corrected) counts[key] = String(n + 1);
  else if (counts[key] !== undefined && n !== null && n < scans.length) counts[key] = String(scans.length);
  const base = { ...typed.base, [key]: typed.base[key] ?? line.n };
  return { typed: { counts, scans: { ...typed.scans, [key]: scans }, base }, repeated: false };
}

/**
 * The cartons the press can NAME: read by the scanner, and every one of them
 * going. Fewer going than were read = which ones is a guess, and the act must
 * not print a guess as a code somebody read.
 */
function namedBoxes(typed: Typed, key: string, n: number): string[] {
  const scanned = typed.scans[key] ?? [];
  return scanned.length > n ? [] : scanned.filter((box) => !box.out).map((box) => box.id);
}

/** The server says these cartons are not here: their scans go, the rest stays as typed. */
export function dropScans(typed: Typed, boxIds: readonly string[]): Typed {
  const gone = new Set(boxIds);
  const scans = Object.fromEntries(
    Object.entries(typed.scans).map(([key, boxes]) => [key, boxes.filter((box) => !gone.has(box.id))]),
  );
  const empty = Object.keys(typed.base).filter((key) => typed.counts[key] === undefined && !scans[key]?.length);
  return clearLines({ ...typed, scans }, empty.map((key) => ({ key })));
}

/**
 * A press was ANSWERED: its numbers are out, and only its. What the keeper
 * typed for the next lot while the answer travelled stays typed, and a carton
 * read meanwhile on a line of the press is the first of a new number.
 *
 * `posted` = the numbers of the sending that was WRITTEN. A press repeated
 * after a lost answer is told about its first sending: the three cartons typed
 * since for another code did not go with it, and clearing them said they had.
 */
export function settlePress(typed: Typed, posted: Typed): Typed {
  let now = typed;
  for (const key of new Set([...Object.keys(posted.counts), ...Object.keys(posted.scans)])) {
    const n = lineCount(posted, key);
    if (!n) continue;
    const sent = new Set((posted.scans[key] ?? []).map((box) => box.code));
    const since = (now.scans[key] ?? []).filter((box) => !sent.has(box.code));
    const base = posted.base[key];
    now = clearLines(now, [{ key }]);
    if (since.length > 0) {
      now = {
        ...now,
        scans: { ...now.scans, [key]: since },
        base: base === undefined ? now.base : { ...now.base, [key]: Math.max(0, base - n) },
      };
    }
  }
  return now;
}

/** A sending nobody answered: the numbers it carried, and what they come to per code. */
export interface Sending {
  typed: Typed;
  boxes: Readonly<Record<string, number>>;
}

export function sendingOf(typed: Typed, groups: readonly { clientId: string; lines: readonly { n: number }[] }[]): Sending {
  const boxes = Object.fromEntries(groups.map((group) => [group.clientId, group.lines.reduce((sum, line) => sum + line.n, 0)]));
  return { typed, boxes };
}

/**
 * Which of the unanswered sendings the server wrote: two may be lost in a row —
 * the first never arrived, the second carried one lot more — and settling by
 * the wrong one left that lot in its box, a tap from going out again. Told by
 * what it wrote; null when no sending comes to that.
 */
export function sendingWritten(sendings: readonly Sending[], groups: readonly { clientId: string; boxes: number }[]): Typed | null {
  const same = sendings.find(
    (sending) =>
      Object.keys(sending.boxes).length === groups.length &&
      groups.every((group) => sending.boxes[group.clientId] === group.boxes),
  );
  return same?.typed ?? null;
}

/**
 * The shelf after a press of ours, before the list is read again: a number typed
 * in that second is about what is LEFT. Over the old figure it was refused as
 * «{name} 5 ta bergan» — by his own name, about his own five.
 */
export function shelfAfter<T extends Shelf>(lines: readonly T[], posted: Typed): T[] {
  return lines.flatMap((line) => {
    const left = line.n - (lineCount(posted, line.key) ?? 0);
    return left > 0 ? [{ ...line, n: left }] : [];
  });
}

export interface PressLine {
  lotId: string;
  truckId: string | null;
  crateId: string | null;
  n: number;
  seen: number;
  boxIds: string[];
}

/** What the press posts: a group per code, only the lines with a number on them. */
export function pressGroups(
  typed: Typed,
  codes: readonly { clientId: string; lines: readonly PartyLine[] }[],
): { clientId: string; lines: PressLine[] }[] {
  return codes.flatMap(({ clientId, lines }) => {
    const chosen = lines.flatMap((line): PressLine[] => {
      const n = lineCount(typed, line.key);
      if (!n) return [];
      return [
        {
          lotId: line.lotId,
          truckId: line.truckId,
          crateId: line.crateId,
          n,
          // The shelf the number is ABOUT, never the one drawn at the press.
          seen: seenOver(typed, line),
          boxIds: namedBoxes(typed, line.key, n),
        },
      ];
    });
    return chosen.length > 0 ? [{ clientId, lines: chosen }] : [];
  });
}

export interface PressTotals {
  /** Cartons in all. */
  boxes: number;
  /** …of them not in a whole crate, and WHOLE crates beside them — «10 karobka + 1 yashik». */
  loose: number;
  crates: number;
}

export function pressTotals(typed: Typed, lines: readonly PartyLine[]): PressTotals {
  let boxes = 0;
  let loose = 0;
  let crates = 0;
  // Three cartons taken out of a crate of ten are three cartons, not a crate.
  const places = new Map<string, PartyLine[]>();
  for (const line of lines) {
    const place = line.crateId ?? line.key;
    const inside = places.get(place);
    if (inside) inside.push(line);
    else places.set(place, [line]);
  }
  for (const inside of places.values()) {
    const n = inside.reduce((sum, line) => sum + (lineCount(typed, line.key) ?? 0), 0);
    boxes += n;
    if (inside[0]!.crateId && allFilled(typed, inside)) crates += 1;
    else loose += n;
  }
  return { boxes, loose, crates };
}

/**
 * Where the rest of a too-big number can come from: the same goods off another
 * truck. Two trucks bring one lot in identical cartons, the keeper counts sixty
 * from the mixed pile, and only the books know that forty-five came on one.
 */
export function restOnAnotherLine(
  typed: Typed,
  line: PartyLine,
  lines: readonly PartyLine[],
): { line: PartyLine; n: number } | null {
  const over = (lineCount(typed, line.key) ?? 0) - line.n;
  if (over <= 0 || line.crateId) return null;
  for (const other of lines) {
    if (other.key === line.key || other.lotId !== line.lotId || other.crateId) continue;
    const room = other.n - (lineCount(typed, other.key) ?? 0);
    if (room >= over) return { line: other, n: over };
  }
  return null;
}

export function moveRest(typed: Typed, line: PartyLine, rest: { line: PartyLine; n: number }): Typed {
  const other = (lineCount(typed, rest.line.key) ?? 0) + rest.n;
  return keepCount(
    keepCount(typeCount(typeCount(typed, line, String(line.n)), rest.line, String(other)), line),
    rest.line,
  );
}

// --- a press with no answer yet ----------------------------------------------

/** One press the server may or may not have written: its id, and the codes it was about. */
export interface PendingPress {
  id: string;
  party: string[];
  /** Whose it was, for the list — the person may not be open any more. */
  who?: string;
  /** The keeper was told «no» on the person's own screen: the list need not say it again. */
  told?: boolean;
}

/** Kept per warehouse; more than this many lost answers in one tab is a broken network, not a queue. */
const PENDING_MAX = 20;

export function readPending(raw: string | null): PendingPress[] {
  try {
    const rows = JSON.parse(raw ?? '[]') as unknown;
    if (!Array.isArray(rows)) return [];
    return rows.filter(
      (row): row is PendingPress =>
        typeof (row as PendingPress | null)?.id === 'string' &&
        Array.isArray((row as PendingPress).party) &&
        (row as PendingPress).party.every((id) => typeof id === 'string'),
    );
  } catch {
    return [];
  }
}

/**
 * The unanswered press of THIS person — found by any code they share with it.
 * Filed under the party's own key it was lost exactly when it mattered: the
 * press emptied the code the key was made of (review KEEP-9).
 */
export function pendingOf(rows: readonly PendingPress[], clientIds: readonly string[]): PendingPress | null {
  return rows.find((row) => row.party.some((id) => clientIds.includes(id))) ?? null;
}

export function keepPending(rows: readonly PendingPress[], press: PendingPress): PendingPress[] {
  return [press, ...rows.filter((row) => row.id !== press.id)].slice(0, PENDING_MAX);
}

export function dropPending(rows: readonly PendingPress[], id: string): PendingPress[] {
  return rows.filter((row) => row.id !== id);
}

// --- the search, over the list already on the phone --------------------------

const digitsOf = (text: string) => text.replace(/\D/g, '');
const wordsOf = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

/** 0 = an exact code, then a code's beginning, then anything else; null = no match. */
function rankOf(query: string, codes: readonly string[], names: readonly string[], phones: readonly string[]): number | null {
  const q = wordsOf(query);
  const folded = foldPlate(query);
  if (folded && codes.some((code) => foldPlate(code) === folded)) return 0;
  if (folded && codes.some((code) => foldPlate(code).startsWith(folded))) return 1;
  if (names.some((name) => wordsOf(name).includes(q))) return 2;
  if (folded && codes.some((code) => foldPlate(code).includes(folded))) return 3;
  // Four digits are the least a person reads out of a phone number.
  const digits = digitsOf(query);
  if (digits.length >= 4 && digits.length === query.replace(/[\s()+-]/g, '').length) {
    if (phones.some((phone) => digitsOf(phone).includes(digits.length > 9 ? digits.slice(-9) : digits))) return 2;
  }
  return null;
}

function ranked<T>(rows: readonly T[], rank: (row: T) => number | null): T[] {
  return rows
    .map((row, at) => ({ row, at, rank: rank(row) }))
    .filter((entry): entry is typeof entry & { rank: number } => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((entry) => entry.row);
}

export function searchParties(parties: readonly IssueParty[], query: string): IssueParty[] {
  if (!query.trim()) return [...parties];
  return ranked(parties, (party) =>
    rankOf(query, party.codes.map((c) => c.code), [party.name, ...party.codes.map((c) => c.name)], party.phones),
  );
}

export function searchMarkings<T extends { marking: string }>(rows: readonly T[], query: string): T[] {
  if (!query.trim()) return [...rows];
  return ranked(rows, (row) => rankOf(query, [row.marking], [], []));
}

export function searchOwners<T extends { code: string; name: string; phones: readonly string[] }>(
  rows: readonly T[],
  query: string,
): T[] {
  if (!query.trim()) return [];
  return ranked(rows, (row) => rankOf(query, [row.code], [row.name], row.phones));
}

/** Trucks whose NAME answers the query — «60 B 777», typed however the plate was read aloud. */
export function searchTrucks<T extends { code: string; plate: string | null }>(trucks: readonly T[], query: string): T[] {
  const folded = foldPlate(query);
  if (folded.length < 2) return [];
  return trucks.filter((truck) => foldPlate(truck.code).includes(folded) || foldPlate(truck.plate ?? '').includes(folded));
}
