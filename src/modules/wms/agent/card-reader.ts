import { inArray } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import { users } from '../../platform/db/schema';
import type { DraftHand } from './hand';
import { recipientsOf, type Speakers } from './speakers';

/**
 * Who a card speaks to, when it tells what a person did (stage 1b, review OWN-1).
 *
 * «Suhbatni o‘zingizga oldingiz», «Javobingiz olindi» were written when a card had one reader: the account's holder, who
 * had done everything a person did on it. On the AI's own number the card has two (speakers.ts — the rahbar, and the
 * o‘rinbosar once it climbed), and the same sentence told each of them that he had done what the other did. So a deed is
 * told by WHO did it: «siz» only to that person, his name to the other; and a deed nothing records the person of — a
 * reply typed on the number's own phone, a mark from before stage 1b — is told without anybody, unless the card has one
 * reader, whose it then was.
 */
export interface CardReader {
  id: string;
  /** This account's cards have one reader, and this is him: a deed nobody recorded the person of was his. */
  sole: boolean;
  /** Lower-cased id → the name as the staff know it, for everybody whose deed the card tells. */
  names: ReadonlyMap<string, string>;
}

/** Who a line names: the reader himself, somebody by name, or a person nothing names (`null`). */
export type Doer = 'you' | { name: string | null };

export function doerFor(by: string | null | undefined, reader: CardReader | null | undefined): Doer {
  // The server's own renders (a length check, a test) read as they always did: one reader, every deed his.
  if (!reader) return 'you';
  if (!by) return reader.sole ? 'you' : { name: null };
  const id = by.toLowerCase();
  if (id === reader.id.toLowerCase()) return 'you';
  return { name: reader.names.get(id) ?? null };
}

/** The Tashkent clock, as every line of a card prints it. */
export function clock(d: Date): string {
  const t = new Date(d.getTime() + 5 * 3_600_000);
  return `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
}

/** The person as a sentence starts with him — a colleague nothing names is still a colleague, never «siz». */
const WHO = (name: string | null) => name ?? 'Hamkasbingiz';

/**
 * The line on the OTHER person's copy of a card in somebody's hands (hand.ts): who, and until when he is waited for.
 * `hand` null: the draft was opened before stage 1b — nothing names the person or his end, and nobody is held.
 */
export function heldLine(hand: Pick<DraftHand, 'until'> | null, act: DraftHand['act'], name: string | null): string {
  const wait = hand ? `${clock(hand.until)} gacha siz hech narsa bosmang` : 'siz hech narsa bosmang';
  switch (act) {
    case 'edit':
      return `✏️ ${WHO(name)} AI matnini o‘zgartirmoqda — ${wait}.`;
    case 'answer':
      return `✍️ ${WHO(name)} savolga javob yozmoqda — ${wait}.`;
    case 'answered':
      return `✍️ ${WHO(name)}ning javobi olindi — AI mijozga javob yozmoqda.`;
  }
}

/** …and what his press on it answers: whose hands, until when, and the one way past them that is never refused. */
export function heldWords(hand: DraftHand, name: string | null): string {
  const past = 'Shoshilinch bo‘lsa: «🙋 Suhbat meniki».';
  switch (hand.act) {
    case 'edit':
      return `✏️ ${WHO(name)} bu javobni o‘zgartirmoqda — ${clock(hand.until)} gacha kuting. ${past}`;
    case 'answer':
      return `✍️ ${WHO(name)} bu savolga javob yozmoqda — ${clock(hand.until)} gacha kuting. ${past}`;
    case 'answered':
      return `✍️ ${WHO(name)} bu savolga javob berdi — AI hozir mijozga yozmoqda, yangi karta keladi.`;
  }
}

/** «Javobingiz» / «Bekzodning javobi» / «Berilgan javob» — the head of an answer quoted back, by whose it was. */
export function answerHead(by: Doer): string {
  if (by === 'you') return 'Javobingiz';
  return by.name ? `${by.name}ning javobi` : 'Berilgan javob';
}

/** This person is the only one the account's cards ever go to, the climb included (`recipientsOf`). */
export function soleReader(s: Speakers, readerId: string): boolean {
  const all = recipientsOf(s, true);
  return all.length === 1 && all[0] === readerId.toLowerCase();
}

/** The names of whoever these ids are, on the caller's handle — no query at all when they name nobody. */
export async function personNames(ids: readonly (string | null | undefined)[], handle: Db | Tx = db): Promise<ReadonlyMap<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== '').map((id) => id.toLowerCase()))];
  if (wanted.length === 0) return new Map();
  const rows = await handle.select({ id: users.id, fullName: users.fullName }).from(users).where(inArray(users.id, wanted));
  return new Map(rows.map((r) => [r.id.toLowerCase(), r.fullName]));
}
