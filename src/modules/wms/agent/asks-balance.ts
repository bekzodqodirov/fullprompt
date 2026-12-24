import { normalizeDigits } from './digits';

/**
 * «Qarzim qancha?» — does the customer ask for HIS OWN balance (stage 6 P2, his 25 b: «balans so'ralganda aytilsin»)?
 *
 * Pure and NARROW: it opens a door (the balance goes with no press), so a phrasing it does not know costs one press and
 * a phrasing it wrongly takes tells somebody his debt unasked. One clause must hold both the word — his own debt, his
 * own balance — and the question. A third person's («akamning qarzi»), a code that is not his, «qarzga bering» (credit
 * asked), «qarzim yo'q» (a statement) are no question about his balance.
 */

const CLAUSE = /[.,;:!\n؛،。，！；]+|\s(?:lekin|ammo|biroq|лекин|аммо|но|but|however)\s/iu;
const L = "(?<![\\p{L}'])";
const R = "(?![\\p{L}'])";

/** His own debt or balance, whole words, by language. */
const OWN = new RegExp(
  [
    // Uzbek, both scripts: «qarzim», «qarzimiz», «balansim», «qarzdorligim», «qancha qarzman / qarzdorman»; the bare word only beside «men / menda / bizda».
    `${L}(?:qarz(?:dorlig)?|balans)(?:im|imiz)(?:ni|da)?${R}`,
    `${L}(?:қарз(?:дорлиг)?|карз(?:дорлиг)?|баланс)(?:им|имиз)(?:ни|да)?${R}`,
    `${L}qarz(?:dor)?(?:man|miz)${R}`,
    `${L}(?:қ|к)арз(?:дор)?(?:ман|миз)${R}`,
    `${L}(?:menda|bizda|mening|bizning|менда|бизда|менинг|бизнинг)\\s+(?:[\\p{L}']+\\s+)?(?:qarz|balans|қарз|карз|баланс)${R}`,
    // Russian: «мой долг», «наш баланс», «я должен», «у меня долг», «моя задолженность».
    `${L}(?:мой|моего|моем|наш|нашего|моя|мою|моей|наша|нашу|нашей)\\s+(?:долг(?:а|е)?|баланс(?:а|е)?|задолженност(?:ь|и))${R}`,
    `${L}у\\s+(?:меня|нас)\\s+(?:[\\p{L}]+\\s+)?(?:долг(?:и|а)?|задолженност(?:ь|и))${R}`,
    // English.
    `${L}(?:my|our)\\s+(?:current\\s+)?(?:balance|debt)${R}`,
    // Chinese, Persian.
    '(?:我|我们)(?:还|总共|一共|现在)*(?:的余额|的欠款)',
    'بدهی\\s*(?:من|ما)|(?:من|ما)\\s+(?:[\\p{L}]+\\s+)?بدهکار',
  ].join('|'),
  'iu',
);

/** «Я должен…», «I owe…», «我欠…» are about papers as often as money: they count only beside «how much». */
const OWE = new RegExp(`${L}(?:я|мы)\\s+(?:вам\\s+)?(?:должен|должна|должны)${R}|${L}(?:i|we)\\s+owe${R}|(?:我|我们)(?:还|总共|一共|现在)*欠`, 'iu');
const HOW_MUCH = new RegExp(`${L}(?:сколько|how\\s+much)${R}|多少|几`, 'iu');

/** The clause asks: how much, is there any, tell me — or it simply ends with a question mark. */
const ASKS = new RegExp(
  [
    `${L}(?:qancha|qanaqa|qanday|necha|nech|nechi|bormi|qoldimi|ayting|ayt|aytib|ko'rsating|yuboring|bilmoqchi\\p{L}*)${R}`,
    `${L}(?:қанча|канча|қандай|кандай|неча|борми|қолдими|колдими|айтинг|айтиб|кўрсатинг)${R}`,
    `${L}(?:сколько|какой|какая|какова|есть|скажите|подскажите|покажите|узнать)${R}`,
    `${L}(?:how\\s+much|what|tell|show|any)${R}`,
    '多少|几|چقدر|چند',
    '[?؟？]',
  ].join('|'),
  'iu',
);

/** Not a question about what he owes: he denies it, he has paid it, or he asks to buy on credit. */
const NOT_ASKING = new RegExp(
  [
    `${L}(?:yo'q|yoq|yo'qku|emasman|to'ladim|to'laganman|berdim|qarzga|йўқ|йук|эмасман|тўладим|қарзга|карзга)${R}`,
    `${L}(?:нет|не|погасил|погасила|оплатил|оплатила|заплатил|в\\s+долг)${R}`,
    `${L}(?:no|not|don't|paid|on\\s+credit)${R}`,
  ].join('|'),
  'iu',
);

const CODE = /(?<![\p{L}\p{N}])[a-z]{2,4}\s?-?\s?\d{1,6}(?![\p{L}\p{N}])/giu;
const plainCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Does a line of his burst ask for his own balance? `ownCodes`: the codes this chat holds — another one refuses the lot. */
export function asksBalance(lines: readonly string[], ownCodes: readonly string[]): boolean {
  const own = new Set(ownCodes.map(plainCode));
  const texts = lines.map((l) => normalizeDigits(l).replace(/[‘’ʻʼ`´′ʹ]/gu, "'"));
  if (texts.some((t) => (t.match(CODE) ?? []).some((c) => !own.has(plainCode(c)) && ownCodes.some((o) => plainCode(c).startsWith(plainCode(o).replace(/\d+$/, '')))))) return false;
  return texts.some((t) => t.split(CLAUSE).some((c) => ((OWN.test(c) && ASKS.test(c)) || (OWE.test(c) && HOW_MUCH.test(c))) && !NOT_ASKING.test(c)));
}
