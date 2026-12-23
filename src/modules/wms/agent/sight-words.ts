import type { CardSight } from './speakers';

/**
 * Law 4 on the WORDS (his answer 17 «VED narxi va mijoz narxi birga — faqat sizda»; stage 1b review LEAK-1). Masking
 * the figures (`sightedInput`, numbers.ts `maskMoney`) left the sentences around them: a seller's copy of a card still
 * read «🧮 VED narxi + ustama», the press answered «VED javobi yoki ustama o‘zgardi», the morning line counted «ustama
 * o‘zgargan» — each one telling the reader that the price he quotes is the VED's figure with a markup on it, which is
 * exactly the relation the law keeps for the owner. Below `all` the server's own sentences are said again in words that
 * name what happened (the price was not sent, the price's calculation moved) and never what it was made of.
 *
 * What this touches is what the SERVER wrote — titles, status lines, refusals, notes, ledger sources, the press's
 * answers, the morning line. Never the customer's words, never the reply he approves, never the VED's own note or
 * reason: those are somebody's words, and re-wording them would put a sentence in their mouth.
 */

/** Words that tell a reader the price is the VED's figure with a markup. The fence and every test read this pattern. */
export const VED_WORDS = /ustama|VED\s+narx|VED\s+chegirma|VED\s+\d/iu;

/** A whole line the twins could not say in this reader's words — shown as withheld, never as the words. */
export const HIDDEN_LINE = '🔒 Bu qator sizga ko‘rsatilmaydi.';
/** …the same inside a line (a ledger source, a reason's detail). */
export const HIDDEN_INLINE = '🔒 ko‘rsatilmaydi';

/**
 * Each server sentence that names the VED's price or the markup, and the words it is said in below `all`. Longest
 * first, so a sentence is said whole before a shorter phrase inside it is; no twin holds a phrase of this list. A new
 * sentence with those words either gets its twin here or is the owner's alone (the fence
 * `tests/unit/agent-sight-words.test.ts` lists where).
 */
export const SIGHT_TWINS: ReadonlyArray<readonly [string, string]> = (
  [
    ['ustama sozlamasi buzilgan — «Suhbatlar → AI sotuvchi» sahifasida qayta yozing', 'narx sozlamasi tekshirilishi kerak'],
    ['ustama o‘zgargan — birinchi VED narxini o‘zingiz tasdiqlang', 'narx hisobi o‘zgargan — birinchi narxni o‘zingiz tasdiqlang'],
    ['VED chegirma bergan — ustamali narx kartaga yozilmaydi', 'hisob sharti bunga yo‘l qo‘ymaydi'],
    ['VED chegirma bergan — bu narxga ustama qo‘shilmaydi', 'hisob sharti bunga yo‘l qo‘ymaydi'],
    ['narx VED narxidan past — ruxsat kutilmoqda', 'ruxsat kutilmoqda'],
    ['narx VED narxidan past chiqdi', 'hisob sharti bunga yo‘l qo‘ymaydi'],
    ['VED javobi yoki ustama o‘zgardi', 'narx hisobi o‘zgardi'],
    ['🧮 VED narxi + ustama', '🧮 Narx javobi'],
    ['🧮 VED narxi (ustamasiz)', '🧮 Narx javobi'],
    ['VED narxi (ustama bilan)', 'narx'],
    ['VED narxi (ustamasiz)', 'narx'],
    ['ustama o‘zgardi', 'narx hisobi o‘zgardi'],
    ['VED narxini', 'narxni'],
    ['VED narxi', 'narx'],
  ] as const
)
  .slice()
  .sort((a, b) => b[0].length - a[0].length);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** The phrase as a pattern whose first letter matches in either case («Ustama o‘zgardi» at a sentence start). */
function phrasePattern(phrase: string): RegExp {
  const [first = '', ...rest] = Array.from(phrase);
  const lower = first.toLowerCase();
  const upper = first.toUpperCase();
  const head = lower === upper ? escape(first) : `[${escape(lower)}${escape(upper)}]`;
  return new RegExp(head + escape(rest.join('')), 'gu');
}

const TWINS: ReadonlyArray<readonly [RegExp, string]> = SIGHT_TWINS.map(([phrase, twin]) => [phrasePattern(phrase), twin] as const);

/**
 * Whether `index` starts a sentence: walking back over what is neither a letter nor a digit (spaces, dashes, emoji), the
 * text's start, a new line or a «.», «!», «?» comes before any word. A count in front («1 — ustama o‘zgargan» on the
 * morning line) is inside the sentence: the twin stays lower case there, as the phrase was.
 */
function atSentenceStart(text: string, index: number): boolean {
  const before = Array.from(text.slice(0, index));
  for (let i = before.length - 1; i >= 0; i--) {
    const ch = before[i]!;
    if (/[\p{L}\p{N}]/u.test(ch)) return false;
    if (ch === '\n' || ch === '.' || ch === '!' || ch === '?') return true;
  }
  return true;
}

/** The twin with its first letter capitalised — the emoji in front of it stays where it is. */
function capitalised(twin: string): string {
  return twin.replace(/\p{L}/u, (ch) => ch.toUpperCase());
}

/** Every phrase of the list said by its twin, in the case the twin is written in — what the fence checks a literal by. */
export function twinWords(text: string): string {
  let out = text;
  for (const [pattern, twin] of TWINS) out = out.replace(pattern, twin);
  return out;
}

/**
 * The server's sentence as THIS reader may read it. `all` reads it as written. Below it every phrase of the list is
 * said by its twin (capitalised where it starts a sentence, never `inline`), and a line that still names the VED's
 * price or the markup — a sentence nobody gave a twin, a model-written question — is withheld whole: fail closed, the
 * reader learns a line was there and not what it said.
 */
export function sightWords(text: string, sight: CardSight, opts: { inline?: boolean } = {}): string {
  if (sight === 'all') return text;
  let out = text;
  for (const [pattern, twin] of TWINS) {
    out = out.replace(pattern, (_match: string, offset: number, whole: string) =>
      !opts.inline && atSentenceStart(whole, offset) ? capitalised(twin) : twin,
    );
  }
  if (!VED_WORDS.test(out)) return out;
  if (opts.inline) return HIDDEN_INLINE;
  return out
    .split('\n')
    .map((line) => (VED_WORDS.test(line) ? HIDDEN_LINE : line))
    .join('\n');
}
