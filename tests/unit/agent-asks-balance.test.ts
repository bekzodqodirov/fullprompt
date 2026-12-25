import { describe, expect, it } from 'vitest';
import { asksBalance } from '@/modules/wms/agent/asks-balance';

/** «Qarzim qancha?» opens a door — the balance goes with no press (his 25 b) — so it is read narrowly, both ways. */

const ASKS = [
  'Qarzim qancha?',
  'assalomu alaykum, qarzimiz qancha qoldi',
  'balansimni ayting',
  'Qarzim bormi?',
  'мой долг сколько?',
  'Здравствуйте. Какой у меня долг?',
  'сколько я вам должен?',
  'what is my balance?',
  'how much do i owe you',
  '我的欠款是多少？',
  'GS777 qarzim qancha',
  'Қарзим қанча?',
];
const NOT = [
  'akamning qarzi qancha?',
  "qarzim yo'q",
  "qarzimni to'ladim",
  'Qarzga bersangiz bo‘ladimi?',
  'GS500 qarzi qancha?',
  'GS500 kodida qarzim qancha?',
  'yukim qachon keladi?',
  'narxi qancha?',
  'я погасил мой долг, когда груз?',
  'я должен прислать паспорт?',
  'можно в долг?',
  'я должен вам список товаров',
];

describe('does he ask for his own balance', () => {
  it.each(ASKS)('asks: %s', (t) => expect(asksBalance([t], ['GS777'])).toBe(true));
  it.each(NOT)('does not: %s', (t) => expect(asksBalance([t], ['GS777'])).toBe(false));
  it('one line of the burst is enough, and an empty burst asks nothing', () => {
    expect(asksBalance(['salom', 'qarzim qancha'], ['GS777'])).toBe(true);
    expect(asksBalance([], ['GS777'])).toBe(false);
  });
});
