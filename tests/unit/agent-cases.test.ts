import { describe, expect, it } from 'vitest';
import {
  CASE_QUESTION_MAX,
  caseQuestionRefusal,
  foldQuestion,
  questionDedupeKey,
} from '@/modules/wms/agent/cases';
import { carriesPrice, relayHeldBy, type LiveReplyShape } from '@/modules/wms/agent/drafts';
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

/**
 * …and a live reply with a PRICE in it. The customer asked for the price and it stands nowhere else, so an answer to
 * another question used to throw it away; now it comes after it. A reply of the machine's with no price gives way as before.
 */
describe('a relayed answer and a live reply that carries a price', () => {
  const reply = (over: Partial<LiveReplyShape> & { policy?: Record<string, unknown> } = {}): LiveReplyShape => ({
    kind: 'reply',
    status: 'pending',
    policy: {},
    proposedBody: 'Assalomu alaykum! Yukingiz haqida yozing.',
    finalBody: null,
    needsOwner: false,
    ownerQuestion: null,
    offerId: null,
    ...over,
  });

  it('it stands — a tool’s figure, the VED’s, an offer, 💵, his ✏️ words, a price merely said', () => {
    for (const [why, over] of Object.entries({
      'the truck’s figure': { proposedBody: '5 kub, 1000 kg yukingiz uchun Toshkentgacha yo‘lkira taxminan 800 $ bo‘ladi.' },
      // The figure is stored whatever the words make of it: «800» with no currency beside it is no money to a reader.
      'the tool’s figure said without its currency': { proposedBody: 'Taxminan 800 bo‘ladi, boj alohida.', policy: { memory: { estimates: [{ total: 800 }] } } },
      'the VED’s price': { proposedBody: 'Hisob tayyor, hammasi birga aytganimizdek.', policy: { memory: { calcPrices: [{ requestId: 'r' }] } } },
      'an offer': { offerId: '0f1e2d3c-4b5a-4968-8776-655443322110' },
      'his 💵': { kind: 'price', proposedBody: 'Yo‘lkira 900 $' },
      'his ✏️ words': { finalBody: 'Kelishdik, 1 100 $ qilamiz' },
      'a price in Russian': { proposedBody: 'Стоимость примерно 800 долларов до Ташкента.' },
      'a price in Chinese': { proposedBody: '运费大约800美元。' },
      'a price per cube': { proposedBody: 'Har kub uchun 160 $ dan.' },
    } satisfies Record<string, Partial<LiveReplyShape> & { policy?: Record<string, unknown> }>)) {
      expect(carriesPrice(reply(over)), why).toBe(true);
      expect(relayHeldBy(reply(over)), why).toBe(true);
    }
  });

  it('the machine’s words with no price give way: a greeting, a question about the cargo, «so‘rab beraman», days, a rewrite of his', () => {
    for (const words of [
      'Assalomu alaykum! Yukingiz haqida yozing.',
      'Ming rahmat! Narxni aytishim uchun yukingiz necha kub va necha kg?',
      'Bu savolingizni so‘rab beraman, javobini shu yerga yozaman.',
      'Yukingiz 5 kub, 1000 kg — to‘g‘rimi?',
      'Yuk odatda 15–25 kunda keladi.',
      'Mashina bilan eng kamida 1 kub yoki 100 kg yuk olamiz.',
      'Да, оплата по прибытии. Сколько кубов и килограммов?',
      '可以，您可以刷卡付款。',
    ]) {
      expect(carriesPrice(reply({ proposedBody: words })), words).toBe(false);
      expect(relayHeldBy(reply({ proposedBody: words })), words).toBe(false);
    }
    // A memory that priced nothing is no price; and his own words, with none in them, are what stands — his, still.
    expect(relayHeldBy(reply({ policy: { memory: { estimates: [], calcPrices: [] }, lesson: { id: 'l' } } }))).toBe(false);
    const his = reply({ finalBody: 'Ertaga aytaman', policy: { memory: { estimates: [{ total: 800 }] } } });
    expect(carriesPrice(his)).toBe(false);
    expect(relayHeldBy(his)).toBe(true);
  });
});
