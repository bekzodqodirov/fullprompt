import { describe, expect, it } from 'vitest';
import {
  CASE_QUESTION_MAX,
  caseQuestionRefusal,
  foldQuestion,
  questionDedupeKey,
} from '@/modules/wms/agent/cases';

/**
 * The pure half of a CASE (stage 1b §4.2, `agent/cases.ts`): which question may go to a person, and when two runs
 * ask the same one. The writer `openCase` is proven against the database in
 * `tests/integration/agent-engine-kernel.integration.test.ts`.
 */

describe('caseQuestionRefusal — a question to a person carries no money (law 4: the card is money-free)', () => {
  it('an empty question is no question', () => {
    expect(caseQuestionRefusal('')).toBe('question_empty');
    expect(caseQuestionRefusal('  \n ')).toBe('question_empty');
  });

  it('the column’s bound counts LETTERS, not bytes — 500 emoji go, 501 do not', () => {
    expect(CASE_QUESTION_MAX).toBe(500);
    expect(caseQuestionRefusal('😀'.repeat(CASE_QUESTION_MAX))).toBeNull();
    expect(caseQuestionRefusal('😀'.repeat(CASE_QUESTION_MAX + 1))).toBe('question_too_long');
    expect(caseQuestionRefusal(` ${'a'.repeat(CASE_QUESTION_MAX)} `)).toBeNull();
  });

  it('a price stated by the lessons’ reader — figures by kind, spelled numerals, «kubiga N dan»', () => {
    expect(caseQuestionRefusal('Kubiga 120 dan bo‘lsa mijozga aytaymi?')).toBe('question_money');
    expect(caseQuestionRefusal('$300 ga rozi bo‘lsa olamizmi?')).toBe('question_money');
    expect(caseQuestionRefusal('Mijoz yuz ellik dollar deyapti, rozimisiz?')).toBe('question_money');
    expect(caseQuestionRefusal('Клиент спрашивает: можно ли 300 за куб?')).toBe('question_money');
  });

  it('a currency named anywhere beside a numeral anywhere — wider than one sentence, on purpose (fail-closed)', () => {
    expect(caseQuestionRefusal('Mijoz dollar bilan to‘laydi. 3 ta mashina kerakmi?')).toBe('question_money');
  });

  it('a currency word with no figure states no money; a measure is not money', () => {
    expect(caseQuestionRefusal('Necha dollar?')).toBeNull();
    expect(caseQuestionRefusal('So‘mda to‘laydimi?')).toBeNull();
    expect(caseQuestionRefusal('Mijoz 20 kub yuk aytdi, Qashqardan qabul qilamizmi?')).toBeNull();
    expect(caseQuestionRefusal('Mijoz 5 kunda yetadimi deb so‘rayapti, nima deymiz?')).toBeNull();
  });
});

describe('the case key — one open case per question per chat', () => {
  it('the fold: compatibility forms, case and every run of white space', () => {
    expect(foldQuestion('  Ｑａｓｈｑａｒｄａ\tYUK\n\nqabul   qilamizmi? ')).toBe('qashqarda yuk qabul qilamizmi?');
  });

  it('the same question in another spacing or case is the same key; another question is another key', () => {
    const a = questionDedupeKey('Qashqarda yuk qabul qilamizmi?');
    expect(questionDedupeKey('  qashqarda   YUK qabul\nqilamizmi? ')).toBe(a);
    expect(questionDedupeKey('Ｑａｓｈｑａｒｄａ yuk qabul qilamizmi?')).toBe(a);
    expect(questionDedupeKey('Andijonda yuk qabul qilamizmi?')).not.toBe(a);
  });

  it('the key is «q:» and an md5 — short enough for the column (openCase refuses past 200)', () => {
    const key = questionDedupeKey('x'.repeat(CASE_QUESTION_MAX));
    expect(key).toMatch(/^q:[0-9a-f]{32}$/u);
    expect(key.length).toBeLessThanOrEqual(200);
  });
});
