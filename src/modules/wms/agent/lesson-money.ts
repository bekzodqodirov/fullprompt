import { currencyBesideQuantity, holdsNumeral, namesCurrency, normalizeDigits, spelledNumeralRuns } from './digits';
import { LESSON_LIMITS } from './lesson-rules';
import { extractNumbers, LESSON_COUNT_AFTER } from './numbers';

/**
 * «Does this text say a price?» as the lesson door reads it — FAIL-CLOSED, because what it guards is said to every
 * customer (a lesson) or shown to every reader of a card (a case's question, stage 1b P2). Moved here VERBATIM from
 * lessons.ts so the case writer (`agent/cases.ts`) asks the one rule without importing the bot's whole graph; pure,
 * and kept out of `lesson-rules.ts` on purpose — that one is in the browser bundle, and this reader is not small.
 *
 * Its behaviour is the reader corpus's `lesson` reader (`tests/unit/fixtures/agent-reader-corpus.ts`): any change here
 * runs the whole corpus first (#1783).
 */

/** What a text is refused for before any name is read — pure. */
export function lessonShapeRefusal(text: string): { code: 'empty' | 'too_long' | 'money'; detail?: string } | null {
  const body = text.trim();
  if (!body) return { code: 'empty' };
  if ([...body].length > LESSON_LIMITS.maxChars) return { code: 'too_long' };
  // A fact's reader (`moneyIn`): in a text that names money a bare figure is money — «Narx: avia 17, avto 160», «Цену
  // называй 17» — less a COUNT (numbers `lesson`): «Narx haqida 1 marta ayt» was refused as the price «1» (review of
  // 0148 as built), and demanding the price word RIGHT before the figure instead let every usual way of stating a
  // price through (fix pass 3). Lessons about HOW to speak of the price are the likeliest ones.
  const money = extractNumbers(body, [], { lesson: true }).find((f) => f.kind === 'money');
  if (money) return { code: 'money', detail: money.raw };
  const unnamed = priceNamingNoMoney(body);
  if (unnamed) return { code: 'money', detail: unnamed };
  return null;
}

/**
 * «Does this text state money?» for a text a PERSON reads beside a chat — a case's question (cases
 * `caseQuestionRefusal`) and the record's notes (record-text `readClaims`, `goalOf`): the lesson door's own money
 * reading, or a figure beside a currency it may not have read as a price. A measure is no money («3 kub», «500 kg»,
 * «1200 dona sumka»); a price is, however it is said («har kilo 17», «narxi 160», «10 % chegirma», «Byudjeti 500 $»).
 */
export function statesMoney(text: string): boolean {
  return lessonShapeRefusal(text)?.code === 'money' || (namesCurrency(text) && holdsNumeral(text));
}

/**
 * A price stated with NO money word (fix pass 6, the hunt #7) — the fact's reader asks for one in the text, and a
 * lesson says the price as people do: by its unit («Avia kilosini 17 deb ayt», «Kubi 160 qilib ayt», «Kilosi 17, kubi
 * 160», «1 kub = 160», «160/kub», «Har kilo 17», «Каждый куб 160», «Every cbm 160», «Air is 17 a kilo»), after the
 * price QUESTION («Mijoz qancha deb so'rasa 160 de», «If asked how much, say 160»), spelled out beside a currency
 * («o'n yetti dollar», «семнадцать долларов»), or counted with «ta» before its currency («17 ta dollar») or after its
 * price word with nothing counted («Narx 17 tadan»). Read FAIL-CLOSED: every bare figure that is no count is a price
 * (fix pass 7 — it was only in a lesson naming a unit or asking the price, and «Avia 17, avto 160» was neither) — a
 * lesson is an instruction, never a source, and a price saved in one is said to every customer.
 */
const LESSON_UNIT = '(?:kub|kilo|kg|tonn|cbm|cubes?|m3|куб|кило|кг|тонн|м3)\\p{L}*';
const LESSON_UNIT_ANY = new RegExp(`(?<![\\p{L}])${LESSON_UNIT}`, 'iu');
const UNIT_BEFORE_FIGURE = new RegExp(`(?<![\\p{L}])${LESSON_UNIT}(?:\\s+(?:uchun|учун|ga|га|за))?\\s*[:=—–-]?\\s*$`, 'iu');
const UNIT_PER_AFTER = new RegExp(`^\\s*(?:/|(?:a|an|per|each|за|в)\\s+)\\s*${LESSON_UNIT}`, 'iu');
const PRICE_ASKED = /(?<![\p{L}])(?:qancha\p{L}*|necha\s+pul|nechpul|қанча\p{L}*|неча\s+пул|сколько|почём|почем|how\s+much|what\s+price)/iu;
const PRICE_WORD_BEFORE = /(?<![\p{L}])(?:narx\p{L}*|нарх\p{L}*|цен\p{L}*|price\p{L}*|tarif\p{L}*|тариф\p{L}*)\s*[:—–-]?\s*$/iu;
const CLASSIFIER_THEN = /^\s*(?:ta|та)(?:dan|дан)?(?:\s+(\S+)|\s*(?:[,.;!?]|$))/iu;
/**
 * What makes a SPELLED numeral in a lesson a price (fix pass 7, the check #11 — «Avia o'n yetti», «Kubi bir yuz
 * oltmish»): a unit, the price question, a road («avia», «avto», «air»), a price word, a floor or a ceiling («past
 * tushma», «не ниже», «minimum»), a discount. A digit needs none of these: it is a price wherever it counts nothing.
 */
const PRICE_CONTEXT =
  /(?<![\p{L}])(?:avia|avto|авиа|авто|air|truck|poyezd|poezd|поезд|rail|fura|фура|narx\p{L}*|нарх\p{L}*|цен\p{L}*|price\p{L}*|tarif\p{L}*|тариф\p{L}*|stavka\p{L}*|ставк\p{L}*|past|ниже|выше|minimum|maximum|минимум|максимум|oshmasin|oshirma|skidka\p{L}*|скидк\p{L}*|chegirma\p{L}*|чегирма\p{L}*|discount\p{L}*)(?![\p{L}])/iu;
/** «Skidka 10 foizdan oshmasin», «Chegirma 5 %» — a discount is a price said as its share. */
const DISCOUNT_WORD = /(?<![\p{L}])(?:skidka|скидк|chegirma|чегирма|discount)\p{L}*/iu;
function priceNamingNoMoney(body: string): string | null {
  const t = normalizeDigits(body);
  if (currencyBesideQuantity(t)) return t.trim();
  const priced = LESSON_UNIT_ANY.test(t) || PRICE_ASKED.test(t) || PRICE_CONTEXT.test(t);
  for (const r of priced ? spelledNumeralRuns(t) : []) {
    if (!LESSON_COUNT_AFTER.test(t.slice(r.index + r.raw.length))) return r.raw;
  }
  for (const f of extractNumbers(t, [], { lesson: true })) {
    if (f.kind === 'date' || f.fixed) continue;
    const before = t.slice(0, f.index);
    const after = t.slice(f.index + f.raw.length);
    if (UNIT_BEFORE_FIGURE.test(before) || UNIT_PER_AFTER.test(after)) return f.raw;
    // «17 ta dollar» — the classifier before its currency; «Narx 17 tadan (deb ayt)» — after its price word, counting
    // nothing a lesson counts (never «Narx so‘rasa, 1 tadan ortiq emoji»: no price word right before it).
    const counted = CLASSIFIER_THEN.exec(after);
    const next = counted?.[1];
    if (counted && ((next !== undefined && namesCurrency(next)) || (PRICE_WORD_BEFORE.test(before) && (next === undefined || !LESSON_COUNT_AFTER.test(next))))) {
      return f.raw;
    }
    // Any bare figure that counts nothing is a price (fix pass 7, the check #11): «Avia 17, avto 160», «Kiyim 160, mebel
    // 140», «160 dan past tushma», «Doimiy mijozga 150 dan ayt», «160 de» named no unit and asked no price, and each was
    // saved to be said to every customer. A lesson is an instruction, never a source.
    if (f.kind === 'plain' && !LESSON_COUNT_AFTER.test(after)) return f.raw;
    if (f.kind === 'percent' && DISCOUNT_WORD.test(t)) return f.raw;
  }
  return null;
}
