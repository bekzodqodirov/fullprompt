import { createHash } from 'node:crypto';
import { clientLabels } from '../../platform/telegram/client-labels';
import type { AgentLocale } from './locale';
import { namedOrigins, namesKashgar, placesOf } from './origin';
import type { TurnPart } from './turn';

/**
 * The CLOSING turn (stage 1c, P6 «Kod»): the customer has decided to ship, a person has pressed «✅ Kod ochish», and up
 * to three messages go — the code and how to mark the boxes, the warehouse's address, and the bot's link. Every word is
 * the code's or the knowledge base's own: the model names the customer's lines and never writes a code or an address
 * (his «kod va manzilni o'zing YOZMA» rule). Pure — `open-code.ts` reads and writes.
 */

/** The languages the first block is written in. A fa/zh customer reads the English one: whoever presses sees it on the card. */
const CODE_LINES = {
  uz: (code: string) => `Sizning kodingiz: ${code}. Yetkazib beruvchingiz har bir qutiga shu kodni yozsin (markirovka).`,
  uz_cyrl: (code: string) => `Сизнинг кодингиз: ${code}. Етказиб берувчингиз ҳар бир қутига шу кодни ёзсин (маркировка).`,
  ru: (code: string) => `Ваш код: ${code}. Попросите поставщика написать его на каждой коробке (маркировка).`,
  en: (code: string) => `Your code: ${code}. Please ask your supplier to write it on every box (shipping mark).`,
} as const;

export type ClosingLocale = keyof typeof CODE_LINES;

export function closingLocaleOf(locale: AgentLocale | null): ClosingLocale {
  if (locale === null) return 'uz';
  return locale in CODE_LINES ? (locale as ClosingLocale) : 'en';
}

export function codeLine(code: string, locale: ClosingLocale): string {
  return CODE_LINES[locale](code);
}

/** The bot's line. The cabinet speaks three languages; the Cyrillic Uzbek reader gets the Uzbek one. */
export function botLine(url: string, locale: ClosingLocale): string {
  return clientLabels(locale === 'uz_cyrl' ? 'uz' : locale).newClientBotLine.replace('{url}', url);
}

export interface AddressFact {
  id: string;
  question: string | null;
  answer: string;
}

/** What `block_ref` pins: the bytes of the fact's answer as they were queued (send step: gone or edited = not sent). */
export function factMd5(answer: string): string {
  return createHash('md5').update(answer, 'utf8').digest('hex');
}

export type CityMatch = { ok: true; fact: AddressFact } | { ok: false; why: 'none' | 'many' | 'kashgar' };

/**
 * The warehouse the customer NAMED, off his own line — one place, one live fact, or a question back to him. Kashgar is
 * refused whatever stands beside it (J24: cargo is not received there), and a city we have no warehouse in answers
 * `none`: which of ours he will bring it to is his to say.
 */
export function warehouseFactFor(line: string | null, facts: readonly AddressFact[]): CityMatch {
  if (namesKashgar(line)) return { ok: false, why: 'kashgar' };
  const named = new Set(namedOrigins(line).map((p) => p.place));
  if (named.size === 0) return { ok: false, why: 'none' };
  const found = facts.filter((f) => [...placesOf([{ name: f.question ?? '', address: f.answer }])].some((place) => named.has(place)));
  if (found.length === 1) return { ok: true, fact: found[0]! };
  return { ok: false, why: found.length === 0 ? 'none' : 'many' };
}

export interface ClosingInput {
  code: string;
  locale: ClosingLocale;
  /** null — the flight: the address is his to write (17 c), so no block is built for it. */
  fact: AddressFact | null;
  /** null — a customer whose card holds no phone, or the link fuse (G10) is spent: the bot could not open for him. */
  botUrl: string | null;
}

/** The turn, in the order the customer reads it. */
export function closingParts(input: ClosingInput): TurnPart[] {
  const parts: TurnPart[] = [{ kind: 'block', body: codeLine(input.code, input.locale) }];
  if (input.fact) {
    parts.push({ kind: 'block', body: input.fact.answer, blockRef: { factId: input.fact.id, md5: factMd5(input.fact.answer) } });
  }
  if (input.botUrl) parts.push({ kind: 'block', body: botLine(input.botUrl, input.locale) });
  return parts;
}

/** Eight characters that name a SET of duplicates in a button: a list that changed since the card was drawn has another. */
export function duplicatesTail(clientIds: readonly string[]): string {
  return createHash('md5').update([...clientIds].map((id) => id.toLowerCase()).sort().join('|')).digest('hex').slice(0, 8);
}

/** The random end of a uuid — never its head, which in a v7 id is its clock (#1530). */
export function idTail(id: string): string {
  return id.replaceAll('-', '').slice(-8).toLowerCase();
}
