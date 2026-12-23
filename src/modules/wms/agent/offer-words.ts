import { dollarsWords } from './calc-markup';

/** recordOffer's own refusals, in his words — each a reason the price stayed off the card. */
export const OFFER_REFUSAL_WORDS: Record<string, string> = {
  quote_expired: 'VED muhrining muddati o‘tgan',
  answer_expired: 'VED javobining muddati o‘tgan',
  superseded: 'VED javobi endi amal qilmaydi (kartada yangiroq javob yoki muhr bor)',
  discounted_no_upsale: 'VED chegirma bergan — ustamali narx kartaga yozilmaydi',
  below_floor_reason_required: 'narx VED narxidan past chiqdi',
  answer_not_usd: 'VED javobi dollarda emas',
  answer_missing: 'VED javobi topilmadi',
  not_found: 'hisob kartada topilmadi',
  price_positive: 'narx noto‘g‘ri',
};

/** The card's «💳» words (§2.4). Pure — the integration test reads them back off the card. */
export const OFFER_WORDS = {
  written: (total: number) => `💳 Kartaga yozildi: ${dollars(total)} $`,
  notWritten: (why: string) => `💳 Kartaga yozilmadi: ${why}`,
  ownText: 'narx qo‘lda yozilgan (✏️) — kartaga ham qo‘lda kiriting',
  noSeat: 'AI o‘rni belgilanmagan',
  seatMoved: 'AI o‘rni boshqa foydalanuvchida',
  behind: 'server hali yangilanmagan',
  foreign: 'bu boshqa sotuvchining kartasi',
  moved: 'VED javobi yoki ustama o‘zgardi — mijozga aytilgan narx endi turmaydi',
  failed: 'kartaga yozib bo‘lmadi',
} as const;

/** «1 359» — whole dollars, the card line's own spelling (calc-markup `dollarsWords`). */
const dollars = (n: number) => dollarsWords(BigInt(Math.round(n)));

/** recordOffer's three stored locales — the agent's own six folded (§2.4: the stored offer text only). */
export function offerLocaleOf(language: string | null): 'uz' | 'ru' | 'en' {
  if (language === 'ru') return 'ru';
  if (language === 'en' || language === 'fa' || language === 'zh') return 'en';
  return 'uz';
}

/** One price's outcome on its card: the line the draft's card shows, and what the ledger keeps. */
export interface OfferLine {
  line: string;
  /** The offer the price was written as, when there is one. */
  offerId: string | null;
  /** Null = the card carries it; else the reason it does not. */
  skip: string | null;
}

export const offerWritten = (total: number, offerId: string | null): OfferLine => ({ line: OFFER_WORDS.written(total), offerId, skip: null });
export const offerSkipped = (why: string, offerId: string | null = null): OfferLine => ({ line: OFFER_WORDS.notWritten(why), offerId, skip: why });
