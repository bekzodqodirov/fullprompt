import { describe, expect, it } from 'vitest';
import { answerSaysArrived, finalPriceIn, paymentConfirmedIn } from '@/modules/wms/agent/money-words';
import { CONCEDE_WORDS, DEBT_REQUEST_WORDS, PAYMENT_CLAIM_WORDS } from '@/modules/wms/agent/tools';
import { MONEY_QUESTIONS } from '@/modules/wms/agent/money-asks';

/** What the money tools tell the model, and the two sentences no reply may say by itself (stage 6 §6.2). */

const all: [string, string][] = [
  ...Object.entries(CONCEDE_WORDS),
  ...Object.entries(PAYMENT_CLAIM_WORDS),
  ...Object.entries(DEBT_REQUEST_WORDS),
].map(([k, v]) => [k, String(v)]);

describe('the money tools speak without a figure', () => {
  it.each(all)('%s: no digit, no floor, no markup, no room', (_k, words) => {
    expect(words).not.toMatch(/\d/);
    expect(words).not.toMatch(/ustama|tannarx|pastki chegara|zaxira|markup|floor/iu);
    expect(finalPriceIn(words)).toBe(false);
  });
  it('the questions the colleague reads carry no figure either', () => {
    for (const q of MONEY_QUESTIONS) expect(q).not.toMatch(/\d/);
  });
});

describe('«oxirgi narx»', () => {
  it.each(['Bu oxirgi narx.', 'eng past narximiz shu', 'Faqat siz uchun shunday narx', 'Это последняя цена', 'дешевле не получится', 'This is our final price', '这是最低价', 'Bundan arzon bo‘lmaydi'])('held: %s', (t) =>
    expect(finalPriceIn(t)).toBe(true),
  );
  it.each(['Yangi narx 1067 $.', 'Narx shu hajm uchun.', 'Oxirgi marta qachon yuborgansiz?', 'Последний вопрос: какой вес?', 'Yukingiz oxirgi mashinada'])('goes: %s', (t) =>
    expect(finalPriceIn(t)).toBe(false),
  );
});

describe('«to‘lovingiz tushdi»', () => {
  it.each(['To‘lovingiz tushdi, rahmat!', 'Pulingiz keldi.', 'Оплата поступила', 'We received your payment', '款已收到', 'To‘lov qabul qilindi'])('held: %s', (t) =>
    expect(paymentConfirmedIn(t)).toBe(true),
  );
  it.each(['To‘lov tushsa, xabar beramiz.', 'Pul tushdimi?', 'Как только оплата поступит, напишем', 'Yukingiz keldi.', 'Chekni buxgalterga berdim, tekshirib javob beramiz.'])('goes: %s', (t) =>
    expect(paymentConfirmedIn(t)).toBe(false),
  );
});

describe('the cashier’s answer to «did his money arrive»', () => {
  it.each(['Ha, tushgan', 'Ha, to‘lov tushgan', 'Да, поступила', 'пришло', 'тушди', '收到了'])('a yes: %s', (t) =>
    expect(answerSaysArrived(t)).toBe(true),
  );
  it.each(['Yo‘q, tushmagan', 'Hali tushgani yo‘q', 'Yarmi tushdi', 'Нет, не поступила', 'пока не пришло', 'Tushgan shekilli', 'Qachon tushgan?', 'еще не пришло', '没收到', 'Tekshiraman'])('not a yes: %s', (t) =>
    expect(answerSaysArrived(t)).toBe(false),
  );
});
