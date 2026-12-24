import { normalizeDigits } from './digits';

/**
 * «Chegirma qilasizmi?» — does a line of the customer ask to pay LESS (stage 6 P1)?
 *
 * Pure and NARROW, like `asks-balance.ts`: it opens the one door the machine lowers a price through by itself, and the
 * model alone deciding «he asked for less» would hand the only discount of the deal to a customer who wrote «rahmat». A
 * phrasing it does not know costs one press — the request becomes a question to a person — and nothing else.
 */

const CLAUSE = /[.,;:!\n؛،。，！；]+|\s(?:lekin|ammo|biroq|лекин|аммо|но|а|but|however)\s/iu;
const L = "(?<![\\p{L}'])";
const R = "(?![\\p{L}'])";

const LESS = new RegExp(
  [
    // Uzbek, both scripts: the discount named, or the price asked down.
    `${L}(?:chegirma|skidka)(?:\\p{L}*)${R}`,
    `${L}(?:чегирма|скидка)(?:\\p{L}*)${R}`,
    `${L}(?:arzonroq|arzonlashtir\\p{L}*|pastroq|kamroq|tushir(?:ib|ing|asiz|asizmi|olmaysizmi)|tushasizmi)${R}`,
    `${L}(?:арзонроқ|арзонрок|арзонлаштир\\p{L}*|пастроқ|пастрок|камроқ|камрок|тушир(?:иб|инг|асиз|асизми))${R}`,
    `${L}arzon\\s+(?:qil(?:ib|ing|asiz|asizmi)|ber(?:ing|asiz|asizmi)|bo'ladimi)${R}`,
    `${L}арзон\\s+(?:қил(?:иб|инг|асиз|асизми)|кил(?:иб|инг|асиз|асизми)|бўладими)${R}`,
    // Russian, English, Chinese, Persian.
    `${L}(?:скид(?:ку|ки|кой|очку)|подешевле|дешевле|уступ(?:ите|ишь|ить|ка|ку)|скиньте|скинете|сбавьте|снизьте|снизить)${R}`,
    `${L}(?:discount|cheaper|lower\\s+(?:the\\s+)?price|better\\s+price|reduce\\s+(?:the\\s+)?price)${R}`,
    '便宜(?:点|一点|些)|打折|优惠|降价|折扣|少(?:点|一点)',
    'تخفیف|ارزان\\s*تر',
  ].join('|'),
  'iu',
);

/** He refuses it, thanks for it, or compares weights: «chegirma kerak emas», «скидка не нужна», «kamroq yuk». */
const NOT_ASKING = new RegExp(
  [
    `${L}(?:kerak\\s*emas|shart\\s*emas|rahmat|керак\\s*эмас|шарт\\s*эмас|раҳмат|рахмат)${R}`,
    `${L}(?:не\\s+(?:нужна|нужно|надо)|без\\s+скидк\\p{L}*|спасибо)${R}`,
    `${L}(?:no\\s+(?:need|discount)|thanks|thank\\s+you)${R}`,
    '不(?:用|需要)|谢谢|ممنون|لازم\\s*نیست',
    `${L}(?:kamroq|pastroq|камроқ|камрок)\\s+(?:yuk|kub|kg|kilo|joy|юк|куб|кг|кило)\\p{L}*`,
  ].join('|'),
  'iu',
);

export function asksDiscount(line: string): boolean {
  const text = normalizeDigits(line).replace(/[‘’ʻʼ`´′ʹ]/gu, "'");
  return text.split(CLAUSE).some((c) => LESS.test(c) && !NOT_ASKING.test(c));
}
