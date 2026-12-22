import { holdsNumeral, normalizeDigits } from './digits';

/**
 * The customer's answer to «Faylingizdan shunday o‘qidim: … To‘g‘rimi?» (stage 2a, docs/ai-toliq/qurish/STAGE-2.md
 * §4.4). Pure, and narrow on the side that costs: a «yes» makes a machine's guess the customer's own figure, so it is a
 * WHOLE message from a closed list, holding no numeral. Everything else that touches the figures is a «no»; a line that
 * does neither («narxi qancha?») decides nothing and the block is shown again.
 */
export type ConfirmVerdict = 'yes' | 'no' | 'undecided';

const YES = new Set(
  [
    'ha', 'xa', 'haa', 'ha ha', 'hop', 'xop', 'togri', 'ha togri', 'hammasi togri', 'ha hammasi togri', 'ha shunday', 'shunday', 'ha albatta', 'tasdiqlayman', 'ha tasdiqlayman',
    'ҳа', 'ха', 'хоп', 'хўп', 'тўғри', 'тугри', 'ҳа тўғри', 'ха тугри', 'ҳаммаси тўғри', 'ха хаммаси тугри', 'шундай', 'ҳа шундай', 'тасдиқлайман',
    'да', 'верно', 'да верно', 'все верно', 'да все верно', 'правильно', 'да правильно', 'все правильно', 'да все правильно', 'подтверждаю', 'да подтверждаю', 'именно',
    'yes', 'yes correct', 'correct', 'right', 'thats right', 'yes thats right', 'all correct', 'confirm', 'confirmed', 'yep', 'yeah',
    '对', '对的', '是', '是的', '没错', '正确', '对 没错', '是的 没错',
    'بله', 'آره', 'درست', 'درست است', 'بله درست است', 'صحیح است',
  ].map((s) => s.normalize('NFKC')),
);
const YES_SIGNS = /^(?:\+|👍|✅|👌|🆗|ok|okay|ок|окей)+$/iu;

/** A line that turns the figures down or changes them — in the six languages. */
const NO =
  /(?<![\p{L}])(?:yo['‘’ʻ`]?q|noto['‘’ʻ`]?g['‘’ʻ`]?ri|xato|emas|lekin|ammo|faqat|йўқ|йуқ|йук|нотўғри|нотугри|хато|эмас|лекин|аммо|фақат|нет|неверно|неправильно|ошибк\p{L}*|но|только|кроме|не|no|not|wrong|incorrect|but|except|خیر|نه|اشتباه|اما|ولی)(?![\p{L}])|不对|不是|错|但是|只有/iu;

const MEASURED = /kub|куб|kg|кг|kil|кил|tonn|тонн|karobk|каробк|короб|quti|қути|dona|дона|шт|cbm|carton|box|公斤|方|箱|کیلو|کارتن/iu;

const fold = (t: string): string =>
  normalizeDigits(t)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ё/gu, 'е')
    .replace(/['‘’ʻʼ`´]/gu, '')
    .replace(/[\u{1F3FB}-\u{1F3FF}\u{FE0F}]/gu, '')
    .replace(/[.,!;:،。，！\s]+/gu, ' ')
    .trim();

const YES_FOLDED = new Set([...YES].map((s) => s.replace(/ё/gu, 'е')));

/**
 * «Ha, narxi qancha?» — the commonest yes of all: a plain «yes» word and then nothing but the question of price or
 * time. The rest is judged too: a «no» word or a numeral in it, and it is no yes.
 */
const YES_THEN_ASKS =
  /^(?:ha|xa|haa|togri|ҳа|ха|тўғри|тугри|да|верно|все верно|yes|correct|对|是的|بله)[ ]?(?:.{0,30} )?(?:narx\p{L}*|qancha\p{L}*|necha\p{L}*|qachon|нарх\p{L}*|қанча\p{L}*|канча\p{L}*|неча\p{L}*|қачон|цен\p{L}*|сколько|стоимост\p{L}*|почем|когда|price|cost|how much|how long|多少.*|价.*|قیمت\p{L}*|چند)(?: .{0,40})?$/iu;

export function confirmVerdict(text: string): ConfirmVerdict {
  const t = fold(text);
  if (t === '') return 'undecided';
  const numeral = holdsNumeral(text);
  if (!numeral && (YES_FOLDED.has(t) || YES_SIGNS.test(t.replace(/ /gu, '')))) return 'yes';
  // «👍 верно», «ha 👍»: the list's word with a sign beside it.
  if (!numeral && YES_FOLDED.has(t.replace(/[👍✅👌🆗+]/gu, '').trim())) return 'yes';
  if (!numeral && !NO.test(text) && YES_THEN_ASKS.test(t.replace(/ ?[?？؟]+/gu, ' ').trim())) return 'yes';
  if (/[?？؟]/u.test(text) && !NO.test(text)) return 'undecided';
  // A figure of theirs, or a spelled one beside what it counts («ikki kub»); «ertaga gaplashamiz» names a day, not a load.
  return /\p{N}/u.test(normalizeDigits(text)) || (numeral && MEASURED.test(text)) || NO.test(text) ? 'no' : 'undecided';
}
