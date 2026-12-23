import { describe, expect, it } from 'vitest';
import { AGENT_TOPIC_KEYS, topicSpec, type AgentTopic } from '@/modules/wms/agent/designations';
import {
  IDENTITY_WORDS,
  notifyAfterFor,
  peopleFor,
  routePlan,
  asksOwnState,
  speaksOfTheirs,
  topicOfLabel,
  type RouteFacts,
  type RoutePerson,
} from '@/modules/wms/agent/routing';

/**
 * `routePlan` (stage 3a §4.1): the ORDER of its rules is the whole of it — a price question sent to a calculator by a
 * label, or a cashier asked about a stranger's money, is each one rule standing after another it should precede.
 * Clock: literal Tashkent instants, the working day 09:00-19:00.
 */
const DAY = new Date('2026-11-18T06:00:00.000Z'); // Wednesday 11:00 in Tashkent
const NIGHT = new Date('2026-11-18T18:00:00.000Z'); // 23:00
const NEXT_MORNING = '2026-11-19T04:00:00.000Z';
const HEAD = 'head';
const DEPUTY = 'deputy';

const person = (userId: string, over: Partial<RoutePerson> = {}): RoutePerson => ({
  userId,
  rank: 1,
  openRoutes: 0,
  reachable: true,
  holdsReady: false,
  scoped: false,
  ...over,
});

const facts = (over: Partial<RouteFacts> & { topic: AgentTopic }): RouteFacts => ({
  on: true,
  question: 'Yuk qachon chiqadi?',
  complaint: false,
  colleague: null,
  cargoAllowed: true,
  holding: new Map(),
  nearOnly: over.topic === 'warehouse',
  people: [person('a')],
  calcAssignee: null,
  pair: [HEAD, DEPUTY],
  cap: 5,
  now: DAY,
  work: { hours: { startMin: 540, endMin: 1140 }, days: { from: 1, to: 6 } },
  route: topicSpec(over.topic).route,
  ...over,
});

const called = (p: ReturnType<typeof routePlan>) => (p.kind === 'routes' ? p.first.map((r) => r.userId) : p.kind);

describe('off is stage 1b, whatever else is true', () => {
  it('every topic, complaining, a colleague’s, unproven, asked twice → the pair’s plain question', () => {
    for (const topic of AGENT_TOPIC_KEYS) {
      const p = routePlan(
        facts({ topic, on: false, complaint: true, colleague: person('s'), cargoAllowed: false, holding: new Map([[topic, [person('a')]]]), question: '100 dollarmi?' }),
      );
      expect(p, topic).toEqual({ kind: 'pair', caseKind: 'question', topic: 'supervisor', allSkipped: false });
    }
  });
});

describe('the order of the rules', () => {
  it('1 — a complaint is the head’s before the money, the seller, the identity and the open topic are asked', () => {
    const p = routePlan(
      facts({ topic: 'money', complaint: true, question: 'Pulim qani, 500 dollar?', colleague: person('s'), cargoAllowed: false, holding: new Map([['money', [person('a')]]]) }),
    );
    expect(p).toEqual({ kind: 'pair', caseKind: 'complaint', topic: 'supervisor', allSkipped: false });
  });

  it('2 — a question naming money is a price question: no label takes it to a calculator or a logist', () => {
    for (const topic of ['customs', 'logistics', 'warehouse'] as const) {
      expect(routePlan(facts({ topic, question: 'Rastamojkasi 300 dollar bo‘ladimi?' })), topic).toMatchObject({ kind: 'pair', topic: 'supervisor' });
      expect(called(routePlan(facts({ topic }))), topic).toEqual(['a']);
    }
  });

  it('2 — …but a PAYMENT names money too, and it is the cashiers’ own question; a price asked of them is the head’s', () => {
    for (const q of ['Mijozning to‘lovi tushdimi?', 'Pulim keldimi?', 'Mijoz 500 dollar o‘tkazdim deyapti, tushdimi?', 'Оплата 300$ дошла?', 'Qarzi qancha qoldi?']) {
      expect(called(routePlan(facts({ topic: 'money', question: q }))), q).toEqual(['a']);
    }
    expect(called(routePlan(facts({ topic: 'card_number', question: 'Karta raqamiga pul o‘tkazsa bo‘ladimi?' })))).toEqual(['a']);
    for (const q of ['Rastamojkasi 300 dollar bo‘ladimi?', 'Narxi qancha?', 'Kubiga necha pul?', 'To‘lovdan chegirma bormi?', 'Цена какая, оплата картой?']) {
      expect(routePlan(facts({ topic: 'money', question: q })), q).toMatchObject({ kind: 'pair', topic: 'supervisor' });
    }
    // Under any other label money is money.
    expect(routePlan(facts({ topic: 'customs', question: 'To‘lovi tushdimi?' }))).toMatchObject({ kind: 'pair' });
  });

  it('3 — a colleague’s customer: price and money go to his seller, everything else to its topic', () => {
    const s = person('s');
    const priced = routePlan(facts({ topic: 'supervisor', colleague: s }));
    expect(priced).toMatchObject({ kind: 'routes', step: 'seller', topic: 'supervisor', climbTo: [HEAD, DEPUTY], rota: null });
    expect(called(priced)).toEqual(['s']);
    expect(called(routePlan(facts({ topic: 'money', colleague: s })))).toEqual(['s']);
    // Money NAMED under a customs label is a price question, so it is the seller's too — rule 2 before rule 3.
    expect(called(routePlan(facts({ topic: 'customs', question: '300 dollarmi?', colleague: s })))).toEqual(['s']);
    expect(called(routePlan(facts({ topic: 'customs', colleague: s })))).toEqual(['a']);
  });

  it('3 — a seller who is the pair, cannot be reached or is full: the pair, and the skip is said', () => {
    expect(routePlan(facts({ topic: 'supervisor', colleague: person(HEAD) }))).toMatchObject({ kind: 'pair', allSkipped: false });
    expect(routePlan(facts({ topic: 'supervisor', colleague: person('s', { reachable: false }) }))).toMatchObject({ kind: 'pair', allSkipped: true });
    expect(routePlan(facts({ topic: 'supervisor', colleague: person('s', { openRoutes: 5 }) }))).toMatchObject({ kind: 'pair', allSkipped: true });
  });

  it('3 — a stranger’s money question reaches neither the seller nor the cashier', () => {
    const refused = { kind: 'refused', reason: 'identity', words: IDENTITY_WORDS };
    expect(routePlan(facts({ topic: 'money', colleague: person('s'), cargoAllowed: false }))).toEqual(refused);
    expect(routePlan(facts({ topic: 'money', cargoAllowed: false }))).toEqual(refused);
  });

  it('4 before 5 — every topic with a cargo proof refuses an unproven chat, and only those', () => {
    for (const topic of AGENT_TOPIC_KEYS) {
      const p = routePlan(facts({ topic, cargoAllowed: false, holding: new Map([[topic, [person('a')]]]) }));
      const spec = topicSpec(topic);
      const pairs = spec.route === 'pair' || spec.route === 'signal';
      expect(p.kind === 'refused' && p.reason === 'identity', topic).toBe(!pairs && spec.proof === 'cargo');
    }
  });

  /**
   * Judged P1-3 reverses the kernel's «already_asked»: refusing a second, DIFFERENT question of an open topic left the
   * customer's new question with nobody. The same question twice is still one case — by its folded key, not here.
   */
  it('5 — a second question of an open topic goes to whoever holds the first, his cap not counted', () => {
    const held = new Map([['customs', [person('b', { openRoutes: 9 })]]]);
    expect(routePlan(facts({ topic: 'customs', holding: held }))).toMatchObject({ kind: 'routes', step: 'first', rota: null, first: [{ userId: 'b' }] });
    expect(called(routePlan(facts({ topic: 'logistics', holding: held })))).toEqual(['a']);
    // …unless a card can no longer reach him: then the topic's people as for any question.
    expect(called(routePlan(facts({ topic: 'logistics', holding: new Map([['logistics', [person('b', { reachable: false })]]]) })))).toEqual(['a']);
    expect(routePlan(facts({ topic: 'supervisor', holding: new Map([['supervisor', [person('b')]]]) })).kind).toBe('pair');
  });

  it('the proof is asked of the QUESTION as well as of the label (L1), and of the head’s topics too', () => {
    const own = 'Yuki Yiwudan chiqdimi, qachon keladi?';
    expect(routePlan(facts({ topic: 'supervisor', question: own, cargoAllowed: false }))).toMatchObject({ kind: 'refused', reason: 'identity' });
    expect(routePlan(facts({ topic: 'supervisor', question: own }))).toMatchObject({ kind: 'pair' });
    for (const q of ['Yukim yetib keldimi?', 'Puli tushdimi?', 'To‘lovi qabul qilindimi?', 'Qarzi qancha?', 'Где мой груз?', 'Оплата дошла?']) {
      expect(asksOwnState(q), q).toBe(true);
    }
    for (const q of ['Yuk necha kunda keladi?', 'To‘lovni naqd qilsa bo‘ladimi?', 'Sklad nechagacha ishlaydi?', 'Chegirma bera olamizmi?', 'Sertifikat kerakmi?']) {
      expect(asksOwnState(q), q).toBe(false);
    }
  });

  it('an ANSWER about this customer’s money or cargo is one however he types it: «your …», Cyrillic, Russian (review 1)', () => {
    // «Pulingiz tushdi» is the sentence the rule was written for, and the possessive list had no «-ingiz» for money: under a
    // wrong label it went by itself to a chat nobody proved.
    for (const a of [
      'Pulingiz tushdi', 'To‘lovingiz qabul qilindi', 'Qarzingiz yo‘q', 'Yukingiz omborda, tayyor', 'Yuk keldi', 'Pulingizni oldik',
      'Пулингиз тушди', 'Тўловингиз тушган', 'Қарзингиз бор', 'Юкингиз келди', 'Юким қаерда?',
      'Ваш груз пришёл', 'Груз уже на складе', 'Ваша оплата поступила', 'Your cargo has arrived', 'We received your payment',
    ]) {
      expect(speaksOfTheirs('customs', 'Sertifikat kerakmi?', a), a).toBe(true);
    }
    for (const a of [
      'Ha, sertifikat kerak', 'Yuk necha kunda kelishi yo‘lga bog‘liq', 'To‘lovni naqd qilsa bo‘ladi', 'Yukni omborga topshirasiz',
      'Груз принимаем каждый день', 'Оплата после получения', 'Юкни омборга топширасиз', 'We accept cargo every day',
    ]) {
      expect(speaksOfTheirs('customs', 'Sertifikat kerakmi?', a), a).toBe(false);
    }
  });

  it('a warehouse question reaches the keepers of THAT warehouse, else only people no warehouse limits (L2)', () => {
    const near = person('n', { scoped: true, holdsReady: true });
    const far = person('f', { scoped: true });
    expect(called(routePlan(facts({ topic: 'warehouse', people: [far, near] })))).toEqual(['n']);
    expect(called(routePlan(facts({ topic: 'warehouse', people: [far, person('o')] })))).toEqual(['o']);
    expect(routePlan(facts({ topic: 'warehouse', people: [far] }))).toMatchObject({ kind: 'pair', topic: 'warehouse' });
  });

  it('6 — nobody designated is the pair in silence; everybody unreachable or full is the pair, said', () => {
    expect(routePlan(facts({ topic: 'logistics', people: [] }))).toMatchObject({ kind: 'pair', topic: 'logistics', allSkipped: false });
    for (const p of [person('a', { reachable: false }), person('a', { openRoutes: 5 })]) {
      expect(routePlan(facts({ topic: 'logistics', people: [p] }))).toMatchObject({ kind: 'pair', topic: 'logistics', allSkipped: true });
    }
    expect(called(routePlan(facts({ topic: 'logistics', people: [person('a', { openRoutes: 4 })] })))).toEqual(['a']);
  });

  it('never answers «nobody»: over every topic and state there is a pair, a person or words', () => {
    for (const topic of AGENT_TOPIC_KEYS) {
      for (const people of [[], [person('a', { reachable: false })], [person('a')]]) {
        for (const cargoAllowed of [true, false]) {
          for (const colleague of [null, person('s')]) {
            const p = routePlan(facts({ topic, people, cargoAllowed, colleague }));
            if (p.kind === 'routes') expect(p.first.length, topic).toBeGreaterThan(0);
            else if (p.kind === 'refused') expect(p.words).not.toBe('');
          }
        }
      }
    }
  });
});

describe('whom, among the topic’s people', () => {
  const pick = (route: RouteFacts['route'], people: RoutePerson[], calcAssignee: RoutePerson | null = null, nearOnly = false) =>
    peopleFor({ ...facts({ topic: 'customs' }), route, people, calcAssignee, nearOnly });

  it('all — everybody of the lowest rank LEFT, so a first rank without Telegram does not hide the second', () => {
    expect(pick('all', [person('a'), person('b'), person('c', { rank: 2 })])).toEqual({ ok: true, userIds: ['a', 'b'], rota: false });
    expect(pick('all', [person('a', { reachable: false }), person('c', { rank: 2 })])).toEqual({ ok: true, userIds: ['c'], rota: false });
  });

  it('the warehouse that holds the ready cargo comes before the rank', () => {
    expect(pick('all', [person('a'), person('b', { rank: 2, holdsReady: true })], null, true)).toMatchObject({ userIds: ['b'] });
    // …and is no reason to call nobody when its own keeper cannot be called.
    expect(pick('all', [person('a'), person('b', { holdsReady: true, reachable: false })], null, true)).toMatchObject({ userIds: ['a'] });
  });

  it('one — the first by rank', () => {
    expect(pick('one', [person('a', { openRoutes: 9 }), person('b'), person('c')])).toMatchObject({ userIds: ['b'], rota: false });
  });

  it('rota — whoever calculates this chat’s open job, else the whole pool for the transaction', () => {
    const pool = [person('a'), person('b'), person('c', { reachable: false })];
    expect(pick('rota', pool, person('b'))).toEqual({ ok: true, userIds: ['b'], rota: false });
    expect(pick('rota', pool, person('b', { openRoutes: 5 }))).toEqual({ ok: true, userIds: ['a', 'b'], rota: true });
    expect(pick('rota', [], person('z'))).toEqual({ ok: true, userIds: ['z'], rota: false });
    const p = routePlan(facts({ topic: 'customs', people: pool }));
    expect(p).toMatchObject({ kind: 'routes', rota: ['a', 'b'], climbTo: [HEAD, DEPUTY] });
  });

  it('a pair member who is the topic’s own person is not climbed to as well', () => {
    expect(routePlan(facts({ topic: 'logistics', people: [person(DEPUTY)] }))).toMatchObject({ climbTo: [HEAD] });
  });
});

describe('when', () => {
  it('a colleague at 23:00 is called at the next working moment; the pair at once, as in 1b', () => {
    const f = facts({ topic: 'logistics', now: NIGHT, people: [person('a'), person(DEPUTY)] });
    const p = routePlan(f);
    expect(p.kind === 'routes' && p.first.map((r) => [r.userId, r.notifyAfter.toISOString()])).toEqual([
      ['a', NEXT_MORNING],
      [DEPUTY, NIGHT.toISOString()],
    ]);
    expect(notifyAfterFor('a', { ...f, now: DAY })).toEqual(DAY);
  });
});

describe('the label the model gives', () => {
  it('knows the five, and anything else is the head’s', () => {
    expect(['customs', 'logistics', 'money', 'warehouse', 'card_number'].map(topicOfLabel)).toEqual(['customs', 'logistics', 'money', 'warehouse', 'card_number']);
    for (const raw of ['other', 'complaint', 'pickup', 'supervisor', 'toString', '', null, 7]) expect(topicOfLabel(raw)).toBe('supervisor');
  });
});
