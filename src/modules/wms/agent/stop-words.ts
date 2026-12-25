import { normalizeDigits } from './digits';

/**
 * «Menga yozmang» — does the customer ask not to be written to any more? (Stage 8 P1, docs/ai-toliq/qurish/
 * STAGE-7-9.md Part B; his 24 a: never again.)
 *
 * A CLOSED list in six languages, read by the CODE over the customer's own lines — never the model's opinion, because a
 * stop missed is a person written to after saying no. A hit is remembered for the PERSON (platform `stopPerson`);
 * answering what they ask goes on, only the unasked stops.
 *
 * Read clause by clause: «yozmang» is also how a thing must NOT be written («xato yozmang», «narxini kamaytirib
 * yozmang», «не пишите на коробке»), so the bare verb counts only as the whole message, and the longer phrases only when
 * nothing but filler stands between their words.
 *
 * PURE. A free-text reader: every change runs the reader corpus (`contact_stop` rows) first.
 */

const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';

// The Uzbek verb forms. «yozma» alone is also «written» («menga yozma javob bering»), so it must end its clause.
const YOZMANG = `(?:yozmang(?:lar|iz|izlar)?${E}|yozma(?=\\s*$)|yozmay\\s+qo'y(?:ing|inglar|avering)${E})`;
const YOZMANG_CYR = `(?:[её]зманг(?:лар|из|излар)?${E}|[её]зма(?=\\s*$)|[её]змай\\s+[қк][ўу]й(?:инг|инглар)${E})`;
const FILL = "(?:(?:boshqa|endi|ortiq|umuman|hech|narsa|qachon|xabar|sms|reklama|iltimos)\\s+){0,4}";
const FILL_CYR = '(?:(?:бош[қк]а|энди|орти[қк]|умуман|[ҳх]еч|нарса|[қк]ачон|хабар|смс|реклама|илтимос)\\s+){0,4}';
const QILMANG = 'qil(?:mang(?:lar|iz|izlar)?|ma)';
const QILMANG_CYR = '[қк]ил(?:манг(?:лар|из|излар)?|ма)';

const CLAUSE = new RegExp(
  [
    // Uzbek Latin. «Boshqa yozmang» opens its clause: «nomini boshqa yozmang» is about a name.
    `${B}(?:menga|bizga)\\s+${FILL}${YOZMANG}`,
    `^${FILL}(?:boshqa|endi|ortiq|umuman)\\s+${FILL}${YOZMANG}`,
    `^${YOZMANG}\\s+(?:menga|bizga)${E}`,
    `(?:kerak\\s*(?:emas|mas)|qiziqma(?:yman|ymiz|diman))\\s+${FILL}${YOZMANG}`,
    `(?:^|${B}(?:meni|bizni)\\s+)${FILL}bezovta\\s+${QILMANG}${E}`,
    `${B}(?:xabar|sms|reklama)(?:lar)?(?:ni)?\\s+(?:boshqa\\s+)?(?:yubor|jo'nat|tashla)mang(?:lar)?${E}`,
    `${B}(?:meni|bizni)\\s+tinch\\s+qo'y(?:ing|inglar)${E}`,
    // Uzbek Cyrillic, with and without its own letters.
    `${B}(?:менга|бизга)\\s+${FILL_CYR}${YOZMANG_CYR}`,
    `^${FILL_CYR}(?:бош[қк]а|энди|орти[қк]|умуман)\\s+${FILL_CYR}${YOZMANG_CYR}`,
    `(?:^|${B}(?:мени|бизни)\\s+)${FILL_CYR}безовта\\s+${QILMANG_CYR}${E}`,
    `${B}(?:хабар|смс|реклама)(?:лар)?(?:ни)?\\s+(?:бош[қк]а\\s+)?(?:юбор|ж[ўу]нат|ташла)манг(?:лар)?${E}`,
    // Russian.
    `${B}не\\s+пиши(?:те)?\\s+(?:(?:больше|сюда|пожалуйста)\\s+)*(?:мне|нам|больше)${E}`,
    `${B}(?:больше\\s+(?:мне\\s+|нам\\s+)?|(?:мне|нам)\\s+(?:больше\\s+)?)не\\s+пиши(?:те)?${E}`,
    `${B}(?:не\\s+(?:надо|нужно)|хватит|перестань(?:те)?|прекрати(?:те)?)\\s+(?:больше\\s+)?(?:мне\\s+|нам\\s+)?(?:писать|(?:слать|присылать|отправлять)\\s+(?:мне\\s+)?(?:сообщени\\p{L}*|смс|реклам\\p{L}*))${E}`,
    `${B}не\\s+(?:присылай|шли|отправляй)(?:те)?\\s+(?:мне\\s+|нам\\s+|больше\\s+)*(?:сообщени\\p{L}*|смс|реклам\\p{L}*)${E}`,
    `${B}отстань(?:те)?${E}`,
    `${B}не\\s+беспокой(?:те)?${E}`,
    `${B}отпиши(?:те)?\\s+(?:меня|нас)${E}`,
    // English.
    `${B}unsubscribe${E}`,
    `${B}stop\\s+(?:writing|messaging|texting|contacting|bothering|spamming)${E}`,
    `${B}(?:don'?t|do\\s+not)\\s+(?:write|text|message|contact|bother|disturb)(?:\\s+to)?\\s+(?:me|us)${E}`,
    `${B}leave\\s+(?:me|us)\\s+alone${E}`,
    // Chinese. «不要再发这个货» is a shipment: the bare «don't send again» must end its clause.
    '(?:别|別|不要|请勿|請勿|勿)再?(?:给我|給我)?再?(?:发|發)(?:消息|信息|短信|广告|廣告|微信)',
    '(?:别|別|不要)再(?:给我|給我)?(?:发|發)了?(?=\\s*$)',
    '(?:别|別|不要|请勿|請勿)(?:再)?(?:打扰|打擾|骚扰|騷擾)',
    '退订|退訂',
    // Persian.
    `${B}پیام\\s+(?:ندهید|ندید|نده|نفرستید|نفرست)${E}`,
    `${B}مزاحم\\s*(?:نشوید|نشو|نشید)${E}`,
  ].join('|'),
  'iu',
);

/** The bare words: a stop only when they are the WHOLE message. */
const WHOLE = new RegExp(
  `^(?:${YOZMANG}|${YOZMANG_CYR}|не\\s+пиши(?:те)?|stop|стоп)$`,
  'iu',
);

/** Politeness and refusals around a stop: they leave nothing to answer. */
const AROUND = new RegExp(
  `${B}(?:iltimos|rahmat|raxmat|kerak\\s*(?:emas|mas)|qiziqmayman|yo'q|menga|boshqa|endi|илтимос|ра[ҳх]мат|керак\\s*эмас|й[ўу][қк]|менга|пожалуйста|спасибо|нет|не\\s+(?:надо|нужно|интересно)|мне|меня|больше|сюда|please|thanks|thank\\s+you|no|me|again|anymore|لطفا|دیگر|به\\s+من)${E}|请|謝謝|谢谢|了`,
  'giu',
);

const fold = (text: string): string =>
  normalizeDigits(text)
    .replace(/[‘’]/gu, "'")
    .toLowerCase()
    .trim();

const clausesOf = (line: string): string[] =>
  line
    .split(/[.,;:!?…\n\r。，！？；、،؛؟()]+/u)
    .map((c) => c.replace(/\s+/gu, ' ').trim())
    .filter(Boolean);

function stopInLine(line: string): boolean {
  const text = fold(line);
  const bare = text.replace(/[^\p{L}\p{N}'\s]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (WHOLE.test(bare)) return true;
  const clauses = clausesOf(text);
  if (clauses.some((c) => CLAUSE.test(c))) return true;
  // «Kerak emas, yozmang»: a refusal and the bare word, and nothing else.
  return clauses.length > 1 && clauses.some((c) => WHOLE.test(c)) && clauses.every((c) => WHOLE.test(c) || rest(c) === '');
}

/** What a clause says beyond the stop and the politeness around it. */
function rest(clause: string): string {
  return clause
    .replace(CLAUSE, ' ')
    .replace(AROUND, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The line that says it (clipped to what the table keeps), or null. `burst` = the customer's own lines. */
export function stopWordsIn(burst: readonly string[]): string | null {
  const said = burst.find(stopInLine);
  return said === undefined ? null : [...said.trim()].slice(0, 200).join('');
}

/**
 * Did the customer write NOTHING else? Then the answer is the one fixed sentence; with a question beside the stop the
 * model answers the question as it always does.
 */
export function onlyStopWords(burst: readonly string[]): boolean {
  if (stopWordsIn(burst) === null) return false;
  return burst.every((line) =>
    clausesOf(fold(line)).every((c) => WHOLE.test(c) || rest(c) === ''),
  );
}
