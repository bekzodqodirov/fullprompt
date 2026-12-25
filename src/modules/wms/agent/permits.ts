import type { BlockKind } from './blocks';
import { normalizeDigits } from './digits';
import { ARRIVED, HIS_CARGO, LISTED_STATUS } from './numbers';
import { askedSentencesOf, CUSTOMS_OFFER_SENTENCE } from './policy';
import { AGENT_LOCALES } from './locale';

/**
 * Permits (stage 3b, second part): what the model may CLAIM in its own words depends on what this run looked up or
 * did. The old policy keeps refusing the promises (discount, guarantee, a day, customs included…) whatever is held
 * here; these are the claims it lets through — that a customer's cargo came, that his money came, and a word about
 * customs beside a price that excludes it. Pure; a miss only ever asks for a person.
 */
export const PERMIT_CLASSES = ['cargo_status', 'payment_received', 'customs_beside_price'] as const;
export type PermitClass = (typeof PERMIT_CLASSES)[number];

/** «To'lovingiz tushdi / Оплата получена / payment received» — nobody but a person says the company has the money. */
const PAYMENT =
  /(?<![\p{L}])(?:to['‘’ʻʼ`]?lov|тўлов|pul(?:ingiz|laringiz)?|пул(?:ингиз|ларингиз)?|оплат|плат[её]ж|деньги|payment|money|پرداخت|پول|付款|款项?|钱)[\p{L}\p{M}]*/iu;
const RECEIVED =
  /(?<![\p{L}])(?:tush(?:di|gan|ibdi)|oldik|yetib\s+keldi|qabul\s+qilin(?:di|gan)|keldi|туш(?:ди|ган|ибди)|олдик|қабул\s+қилин(?:ди|ган)|келди|получ(?:ен|ил)[\p{L}]*|поступил[\p{L}]*|приш(?:ла|ло|ли|[её]л)|received|arrived|has\s+come|دریافت|رسید)(?![\p{L}])|已?(?:收到|到账)/iu;
const IF_OR_SHOULD = /(?<![\p{L}])(?:agar|агар|если|if|when|после|keyin|кейин|after|kerak|керак|нужно|should|اگر|如果)(?![\p{L}])/iu;
const CUSTOMS = /rastamoj|растамож|bojxona|божхона|таможен|customs|گمرک|ترخیص|清关|海关/iu;
/** Asian scripts have no word for «your cargo» in `HIS_CARGO`: said plainly here. */
const HIS_CARGO_ASIA = /بار\s*(?:شما|تان)|您的货|你的货/u;
const ARRIVED_ASIA = /رسید|رسیده|到了|已到|到达|在仓库/u;

const OFFERS: ReadonlySet<string> = new Set(AGENT_LOCALES.map((l) => CUSTOMS_OFFER_SENTENCE[l]));

/** The claims in the model's own words that nothing in this run holds up. */
export function permitMisses(prose: readonly string[], placed: readonly BlockKind[]): PermitClass[] {
  const missing = new Set<PermitClass>();
  const priced = placed.includes('price_truck') || placed.includes('price_avia');
  for (const text of prose) {
    let said = text;
    for (const offer of OFFERS) said = said.replaceAll(offer, ' ');
    const t = normalizeDigits(said);
    if (priced && CUSTOMS.test(t)) missing.add('customs_beside_price');
    for (const { text: s, asked } of askedSentencesOf(t)) {
      if (asked || IF_OR_SHOULD.test(s)) continue;
      if (PAYMENT.test(s) && RECEIVED.test(s)) missing.add('payment_received');
      if (placed.includes('cargo_status')) continue;
      if ((HIS_CARGO.test(s) && (ARRIVED.test(s) || LISTED_STATUS.test(s))) || (HIS_CARGO_ASIA.test(s) && ARRIVED_ASIA.test(s))) {
        missing.add('cargo_status');
      }
    }
  }
  return [...missing];
}
