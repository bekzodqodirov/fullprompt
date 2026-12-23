import { describe, expect, it } from 'vitest';
import {
  CASE_QUESTION_MAX,
  caseQuestionRefusal,
  foldQuestion,
  questionDedupeKey,
} from '@/modules/wms/agent/cases';
import { relayHeldBy, type LiveReplyShape } from '@/modules/wms/agent/drafts';
import { AVIA_ADDRESS_ORDER } from '@/modules/wms/agent/record-text';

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

/**
 * Whose place a relayed answer may take (`relayHeldBy`): the card that only asks for the flight's address was the one
 * thing standing in a flight's chat, and it turned back every answer of his to another question — twice, and the answer
 * was dropped (third check, R3).
 */
describe('a relayed answer and the live card that asks for the flight’s address', () => {
  const ASKS = `Avia: 30 kg, qayerdan: Shenzhen — ${AVIA_ADDRESS_ORDER}`;
  const card = (over: Partial<LiveReplyShape> & { policy?: Record<string, unknown> } = {}): LiveReplyShape => ({
    kind: 'reply',
    status: 'pending',
    policy: { forcedQuestion: 'avia', aviaOwed: true },
    proposedBody: 'Rahmat, ma’lumotlarni oldik.',
    finalBody: null,
    needsOwner: true,
    ownerQuestion: ASKS,
    offerId: null,
    ...over,
  });

  it('nothing on it but that question: the answer takes its place, and the question lives on elsewhere', () => {
    expect(relayHeldBy(card())).toBe(false);
  });

  it('a figure, an offer, his own words, his hand on it: that card is decided first', () => {
    for (const [why, over] of Object.entries({
      'the flight’s price': { proposedBody: 'Toshkentgacha avia 30 kg — taxminan $510.' },
      'the days it takes': { proposedBody: 'Avia 3-5 kun.' },
      'his 💵': { offerId: '0f1e2d3c-4b5a-4968-8776-655443322110' },
      'a price card': { kind: 'price' },
      'his ✏️ words': { finalBody: 'Manzil: Guangzhou, Baiyun, 88-uy' },
      'his ✏️ in hand': { status: 'editing' },
      'the VED’s answer on it': { policy: { forcedQuestion: 'avia', calcAnswer: { requestId: 'r' } } },
      'another answer of his on it': { policy: { forcedQuestion: 'avia', caseRelay: { caseId: 'c', week: false } } },
    } satisfies Record<string, Partial<LiveReplyShape>>)) {
      expect(relayHeldBy(card(over)), why).toBe(true);
    }
  });

  it('another question joined to it is his to answer on that very card; every other held reply is as it was', () => {
    expect(relayHeldBy(card({ ownerQuestion: `Temir yo‘l narxini siz ayting. · ${ASKS}` }))).toBe(true);
    expect(relayHeldBy(card({ policy: { forcedQuestion: 'rail' }, ownerQuestion: 'Temir yo‘l narxini siz ayting.' }))).toBe(true);
    expect(relayHeldBy(card({ policy: {}, ownerQuestion: 'Shanba ishlaysizmi?' }))).toBe(true);
    // An ordinary reply that asks nobody anything gives way, as before.
    expect(relayHeldBy(card({ policy: {}, needsOwner: false, ownerQuestion: null }))).toBe(false);
  });
});
