import { phoneDigits } from '../../platform/clients/phone';

/**
 * One human being at the counter (docs/YUK-BERISH.md §2, his 4a: «bir odamning
 * bir nechta kodi bo'lsa — hammasi bitta ekranda, bitta bosishda»).
 *
 * Pure, so the grouping can be proved over literals (#166).
 */

/**
 * One line of a code's cargo as the counter shows it: a lot, off one truck —
 * its LOOSE cartons, or the ones closed inside one crate. A crate is a place
 * of its own (judge K1): people count «1 mesta», so a number typed for loose
 * cartons never reaches into a crate, and a crate goes by its own tick.
 */
export interface PartyLine {
  /** `lineKey(lotId, truckId, crateId)` — what a typed number is filed under. */
  key: string;
  lotId: string;
  truckId: string | null;
  crateId: string | null;
  crateCode: string | null;
  letter: string | null;
  zh: string;
  ru: string | null;
  /** Cartons standing here on this line. */
  n: number;
}

export interface PartyCode {
  clientId: string;
  code: string;
  name: string;
  boxes: number;
  lines: PartyLine[];
}

export interface IssueParty {
  /** Stable while the same codes stand here — the smallest client id. */
  key: string;
  /**
   * These codes are ONE human being for certain — grouped under a person, or
   * carrying one name and one number — so one press may fill all of them.
   * False: they only share a phone (a broker's number stands on several
   * strangers' cards, DECISIONS #111). They still stand on one screen, and
   * each code is filled by its own button.
   */
  sure: boolean;
  /** What to print big: the person's name, or the biggest code's own. */
  name: string;
  phones: string[];
  codes: PartyCode[];
  boxes: number;
}

export interface CodeOnShelf extends PartyCode {
  phones: readonly string[];
  personId: string | null;
  personName: string | null;
  personPhones: readonly string[];
}

export function lineKey(lotId: string, truckId: string | null, crateId: string | null = null): string {
  return `${lotId}|${truckId ?? ''}|${crateId ?? ''}`;
}

/**
 * A phone on more codes than this is nobody's: a placeholder somebody typed
 * for «no number», or the office's own. Counted over the whole client BOOK
 * (`PhoneBook`), never over today's shelf — a placeholder on forty cards is
 * five strangers here today (judge ACC-1). It is still PRINTED beside its
 * code; it only stops deciding that two codes are one person.
 */
export const SHARED_PHONE_MAX = 8;

/** The app's phone rule (`phonesMatch`) as a key: the last nine digits; shorter numbers group nobody. */
export function phoneKey(phone: string): string | null {
  const digits = phoneDigits(phone);
  return digits.length >= 9 ? digits.slice(-9) : null;
}

/** How many codes of the whole book carry this number — asked of the caller, who has the database. */
export type PhoneBook = (key: string) => number;

const nameKey = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, ' ');

/** One name, typed for a person and not a code standing in for a missing one. */
function sameNamed(members: readonly CodeOnShelf[]): boolean {
  const names = new Set(members.map((m) => nameKey(m.name)));
  if (names.size !== 1) return false;
  const [name] = [...names];
  return !!name && !members.some((m) => nameKey(m.code) === name);
}

/**
 * Codes → people at the counter.
 *
 *  1. The person record decides first: somebody grouped those codes by hand.
 *  2. A code with no person joins the ONE person its number leads to. A number
 *     that leads to two different people says nothing (the house rule of
 *     `suggestGroups`): the code stands alone.
 *  3. The rest join by a number they share DIRECTLY — never through a third
 *     code — because his clients routinely hold three codes on one number and
 *     most were never grouped by hand.
 *
 * A code with none of these is a party of its own — never one keyed on «no
 * person», which would fold every ungrouped customer into one row.
 */
export function groupParties(codes: readonly CodeOnShelf[], book: PhoneBook): IssueParty[] {
  const joins = (key: string) => book(key) <= SHARED_PHONE_MAX;
  const keysOf = (phones: readonly string[]) =>
    [...new Set(phones.flatMap((phone) => phoneKey(phone) ?? []))].filter(joins);

  const groups: CodeOnShelf[][] = [];
  const byPerson = new Map<string, CodeOnShelf[]>();
  const personOfPhone = new Map<string, Set<string>>();
  for (const code of codes) {
    if (!code.personId) continue;
    const mine = byPerson.get(code.personId);
    if (mine) mine.push(code);
    else {
      const fresh = [code];
      byPerson.set(code.personId, fresh);
      groups.push(fresh);
    }
    for (const key of keysOf([...code.phones, ...code.personPhones])) {
      personOfPhone.set(key, (personOfPhone.get(key) ?? new Set()).add(code.personId));
    }
  }

  const loose: CodeOnShelf[] = [];
  for (const code of codes) {
    if (code.personId) continue;
    const people = new Set(keysOf(code.phones).flatMap((key) => [...(personOfPhone.get(key) ?? [])]));
    if (people.size === 0) loose.push(code);
    else if (people.size === 1) byPerson.get([...people][0]!)!.push(code);
    else groups.push([code]);
  }

  const byPhone = new Map<string, CodeOnShelf[]>();
  for (const code of loose) for (const key of keysOf(code.phones)) byPhone.set(key, [...(byPhone.get(key) ?? []), code]);
  const placed = new Set<string>();
  // The number most codes share speaks first; ties by the number itself, so
  // the answer does not depend on the order the rows arrived in.
  for (const [, sharing] of [...byPhone].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))) {
    const free = sharing.filter((code) => !placed.has(code.clientId));
    if (free.length < 2) continue;
    for (const code of free) placed.add(code.clientId);
    groups.push(free);
  }
  for (const code of loose) if (!placed.has(code.clientId)) groups.push([code]);

  return groups
    .map((members) => {
      const sorted = [...members].sort((a, b) => b.boxes - a.boxes || a.code.localeCompare(b.code));
      const person = sorted.find((m) => m.personId && m.personName?.trim());
      // Somebody typed a person's name and number deliberately, so those lead.
      const phones: string[] = [];
      const seen = new Set<string>();
      for (const phone of [...sorted.flatMap((m) => m.personPhones), ...sorted.flatMap((m) => m.phones)]) {
        const text = phone.trim();
        const key = phoneKey(text) ?? text;
        if (!text || seen.has(key)) continue;
        seen.add(key);
        phones.push(text);
      }
      return {
        key: members.map((m) => m.clientId).sort()[0]!,
        sure:
          members.length === 1 ||
          (members[0]!.personId !== null && members.every((m) => m.personId === members[0]!.personId)) ||
          sameNamed(members),
        name: person?.personName?.trim() || sorted.find((m) => m.name.trim())?.name.trim() || sorted[0]!.code,
        phones,
        boxes: members.reduce((sum, m) => sum + m.boxes, 0),
        codes: sorted.map(({ clientId, code, name, boxes, lines }) => ({ clientId, code, name, boxes, lines })),
      };
    })
    .sort((a, b) => b.boxes - a.boxes || a.codes[0]!.code.localeCompare(b.codes[0]!.code));
}
