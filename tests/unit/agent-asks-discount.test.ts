import { describe, expect, it } from 'vitest';
import { asksDiscount } from '@/modules/wms/agent/asks-discount';

/** Which line of a customer may open the ONE discount the machine gives by itself (stage 6 P1). */
describe('asksDiscount', () => {
  it.each([
    'Chegirma bormi?',
    'Qimmat ekan, arzonroq qilib bering',
    'Арзонроқ қилиб беринг',
    'Rahmat, lekin chegirma qilasizmi?',
    'Скидка будет?',
    'Дорого, сделайте подешевле',
    'Any discount?',
    '能便宜点吗',
    'تخفیف دارید؟',
  ])('asks: %s', (line) => expect(asksDiscount(line)).toBe(true));

  it.each([
    'Rahmat, narxni ko‘rdim',
    'Qimmat ekan',
    'Chegirma kerak emas',
    'Скидка не нужна',
    'Yuk kamroq yuk bo‘ladi, 3 kub',
    'Yukim qachon keladi?',
    'No discount needed',
    'Narxi 1100$ bo‘ldimi?',
  ])('does not: %s', (line) => expect(asksDiscount(line)).toBe(false));
});
