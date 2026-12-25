/**
 * Two things a reply may never say by itself (stage 6 §6.2): that a price is the LAST one — it is an ultimatum, and
 * untrue while a person can still lower it — and that a payment ARRIVED, which is a fact of the ledger and of nobody's
 * picture. Both are holds of the gate, read off the reply's own words; a person's ✅ sends either.
 *
 * PURE. Free-text readers over a closed list: a false hit costs one press, a miss costs a false word to a customer.
 * Every change runs the reader corpus (`money_words` rows) first.
 */

const B = "(?<![\\p{L}\\p{N}'])";
const E = "(?![\\p{L}\\p{N}'])";
const flat = (s: string) => s.normalize('NFKC').replace(/[‘’ʻʼ`´′ʹ]/gu, "'");

const FINAL = new RegExp(
  [
    `${B}(?:oxirgi|oxirgisi|eng\\s+(?:past|oxirgi))\\s+(?:\\p{L}+\\s+)?(?:narx|baho|taklif)\\p{L}*`,
    `${B}(?:охирги|энг\\s+(?:паст|охирги))\\s+(?:\\p{L}+\\s+)?(?:нарх|баҳо|таклиф)\\p{L}*`,
    // «Eng arzon narx mashinada» compares roads and «минимальная стоимость зависит от груза» explains a tariff; the
    // ultimatum is about THIS price or this customer.
    `${B}(?:bu|shu|sizga|sizlarga|бу|шу|сизга)\\s+(?:\\p{L}+\\s+){0,2}(?:eng\\s+arzon|энг\\s+арзон)\\s+(?:narx|baho|taklif|нарх|баҳо|таклиф)\\p{L}*`,
    `${B}(?:eng\\s+arzon|энг\\s+арзон)\\s+(?:narx|нарх)\\p{L}*\\s+(?:shu|bu|шу|бу)${E}`,
    `${B}(?:это|эта|вам)\\s+(?:\\p{L}+\\s+){0,2}минимальн\\p{L}+\\s+(?:цен|предложени|стоимост)\\p{L}*`,
    `${B}минимальн\\p{L}+\\s+(?:цен|предложени|стоимост)\\p{L}*\\s+для\\s+(?:вас|тебя)${E}`,
    `${B}(?:narx|bundan)\\p{L}*\\s+(?:\\p{L}+\\s+)?(?:past|arzon)(?:roq)?(?:ga|i)?\\s+(?:bo'lmaydi|tushmaydi|tushira\\s+olmaymiz|yo'q)${E}`,
    `${B}faqat\\s+siz(?:ga|\\s+uchun)${E}`,
    `${B}фақат\\s+сиз(?:га|\\s+учун)${E}`,
    `${B}(?:последн|окончательн|крайн)\\p{L}+\\s+(?:\\p{L}+\\s+)?(?:цен|предложени|стоимост)\\p{L}*`,
    `${B}(?:дешевле|ниже)\\s+(?:уже\\s+)?(?:не\\s+(?:будет|можем|получится)|нельзя)${E}`,
    `${B}только\\s+для\\s+вас${E}`,
    `${B}(?:final|last|lowest|best\\s+possible)\\s+(?:possible\\s+)?(?:price|offer)${E}`,
    `${B}(?:just|only)\\s+for\\s+you${E}`,
    '最后(?:的)?(?:价|报价)|最低价|底价|(?:只|仅)(?:给|为)(?:你|您)',
    'آخرین\\s*قیمت|قیمت\\s*(?:نهایی|آخر)|فقط\\s*(?:برای|به)\\s*شما',
  ].join('|'),
  'iu',
);

const PAID = new RegExp(
  [
    `${B}(?:to'lov|pul)\\p{L}*\\s+(?:\\p{L}+\\s+){0,2}(?:tushdi|tushgan|keldi|kelib\\s+tushdi|qabul\\s+qilindi|topildi|tasdiqlandi|yetib\\s+keldi|oldik|ko'rindi)${E}`,
    `${B}(?:тўлов|пул)\\p{L}*\\s+(?:\\p{L}+\\s+){0,2}(?:тушди|тушган|келди|қабул\\s+қилинди|кабул\\s+килинди|топилди|тасдиқланди|етиб\\s+келди|олдик|кўринди)${E}`,
    `${B}(?:оплат|плат[её]ж|деньг|перевод|средств)\\p{L}*\\s+(?:\\p{L}+\\s+){0,2}(?:поступил[аои]?|получен[аоы]?|получил[аи]?|приш[её]л|пришл[аои]|зачислен[аоы]?|принят[аоы]?|подтвержд[её]н[аоы]?|найден[аоы]?|дош[её]л|дошл[аои])${E}`,
    `${B}(?:поступил[аои]?|получил[аи]?|приняли|пришл[аои]|приш[её]л)\\s+(?:\\p{L}+\\s+){0,2}(?:оплат|плат[её]ж|деньг|перевод|средств)\\p{L}*`,
    `${B}(?:payment|money|transfer)\\s+(?:\\p{L}+\\s+){0,2}(?:received|arrived|confirmed|accepted|found|credited)${E}(?!\\s+(?:in|by|at|via|on|only)${E})`,
    `${B}(?:we\\s+(?:have\\s+)?(?:received|got|confirmed)|we've\\s+(?:received|got))\\s+(?:\\p{L}+\\s+){0,2}(?:payment|money|transfer)${E}`,
    '(?:款项?|付款|货款|钱)(?:已经?|都)?(?:收到|到账|到了|确认)(?!了?(?:后|之后|以后))|(?:收到|确认)(?:了)?(?:您|你)?(?:的)?(?:款|付款|货款|钱)',
    '(?:پرداخت|پول|واریز|مبلغ)[^.!?؟\\n]{0,20}(?:دریافت\\s*شد|رسید|تایید\\s*شد|تأیید\\s*شد|پیدا\\s*شد)',
  ].join('|'),
  'iu',
);

/** «Pul tushdimi?», «to'lov tushgach», «если оплата поступит» ask or condition; nothing is claimed. */
const NOT_SAID = new RegExp(
  `[?？؟]|${B}(?:tushsa|kelsa|tushgach|tushgandan|kelgach|agar|qachon|если|когда|после|как\\s+только|if|when|once|after|агар|тушса|тушгач|agarda)${E}|如果|等|اگر|وقتی`,
  'iu',
);

const sentences = (s: string) => flat(s).match(/[^.!?？؟。！\n]+[.!?？؟。！\n]*/gu) ?? [];

export function finalPriceIn(body: string): boolean {
  return FINAL.test(flat(body));
}

export function paymentConfirmedIn(body: string): boolean {
  return sentences(body).some((s) => PAID.test(s) && !NOT_SAID.test(s));
}

const ARRIVED = new RegExp(
  `${B}(?:tush(?:di|gan)|kel(?:di|gan)|qabul\\s+qilin(?:di|gan)|oldik|тушди|тушган|келди|келган|олдик|поступил[аои]?|пришл[аои]|приш[её]л|получил[аи]?|получен[аоы]?|зачислен[аоы]?|received|arrived|credited)${E}|收到|到账|到了|رسید|دریافت\\s*شد`,
  'iu',
);
/** «Yo'q», «hali tushmagan», «частично», «кажется»: anything short of a plain yes is not one. */
const NOT_A_YES = new RegExp(
  `${B}(?:yo'q|hali|emas|qisman|yarmi|shekilli|balki|bo'lsa\\s+kerak|\\p{L}+(?:madi|magan|маган|мади)|йўқ|йук|ҳали|хали|эмас|қисман|нет|не|ещ[её]|пока|част\\p{L}*|половин\\p{L}*|кажется|наверно\\p{L}*|no|not|yet|part|partly|partially|half|maybe|probably)${E}|n't|没|未|不|还|نشد|نرسید|هنوز`,
  'iu',
);

/** Did the PERSON who was asked «did his money arrive» plainly say yes? His word is what a relay may say back
 * (stage 3a, the cashier's answer); a no, a doubt or a condition leaves the sentence for somebody's ✅. */
export function answerSaysArrived(answer: string): boolean {
  const s = flat(answer);
  return ARRIVED.test(s) && !NOT_A_YES.test(s) && !NOT_SAID.test(s);
}
