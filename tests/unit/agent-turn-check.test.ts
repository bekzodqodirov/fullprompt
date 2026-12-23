import { describe, expect, it } from 'vitest';
import type { NumberSource } from '@/modules/wms/agent/numbers';
import { checkAgentReply, checkTurn, type PolicyHit, type PolicyInput, type PolicyResult } from '@/modules/wms/agent/policy';
import { readsWarehouses } from '@/modules/wms/agent/policy-input';
import { joinParts, partTexts, readingsOf, type TurnPart } from '@/modules/wms/agent/turn';

/**
 * The check of a TURN (stage 1b P1, `checkTurn`, policy.ts): every part as the message the customer reads alone, AND
 * the whole turn in every reading (`readingsOf`, turn.ts) — the union. What this file pins:
 *
 * - one prose part IS `checkAgentReply` of its trimmed body — the same hits in the same order, the same ledger — so
 *   every corpus and every eval measured before parts measures the same thing;
 * - a split only ever ADDS: each part's own check and the paragraph reading's are the floor;
 * - the rules that are the message's (`too_long`, G10's same-text count) and the turn's (`questions`), and the parts
 *   the code writes (a `block` is not asked G5, a `block` and the `holding` line have no same-text count);
 * - the RUNNING reading — a sentence the machine's split cut in two is read whole, and it can take a hedge back;
 * - the ledger is every reading's, a figure counted as often as it is written.
 *
 * The world is `agent-policy.test.ts`'s: the same chat, the same staff, the same canary.
 */

const world: Omit<PolicyInput, 'body' | 'fingerprintPeers'> = {
  language: 'uz',
  customerScript: 'latin',
  numberSources: [],
  removeWhole: [],
  ownCodes: ['GS777'],
  bookCodes: new Set(),
  codePrefix: 'GS',
  allowedPhones: [],
  allowedUrls: [],
  mapUrls: ['https://yandex.uz/maps/-/CXQr78ni'],
  askedLocation: false,
  staffNames: ['Umriddin Karimov', 'Siroj Aliyev'],
  canary: 'zq7-canary-41',
  urlsToChat7d: 0,
  urlsToday: 0,
  hasEstimate: false,
  fromOurWarehouse: false,
};

/** A tool's truck estimate — what lets «330 $» through, and what asks the price its «taxminan» and its exclusion. */
const ESTIMATE: Partial<PolicyInput> = {
  numberSources: [{ value: 330, kind: 'money', label: 'yo‘lkira hisobi', origin: 'tool' } satisfies NumberSource],
  hasEstimate: true,
};

const HOLDING = 'Savolingizni rahbarga yetkazdim, javobini shu yerga yozaman.';
const ADDRESS = '浙江省义乌市福田街道';

const prose = (...bodies: string[]): TurnPart[] => bodies.map((body) => ({ kind: 'prose', body }));

function turn(parts: TurnPart[], patch: Partial<PolicyInput> = {}, peers: { parts?: number[]; turn?: number } = {}): PolicyResult {
  return checkTurn({
    ...world,
    ...patch,
    parts,
    partFingerprintPeers: peers.parts ?? parts.map(() => 0),
    turnFingerprintPeers: peers.turn ?? 0,
  });
}

function one(body: string, patch: Partial<PolicyInput> = {}, fingerprintPeers = 0): PolicyResult {
  return checkAgentReply({ ...world, ...patch, body, fingerprintPeers });
}

const said = (hits: readonly PolicyHit[]) => hits.map((h) => (h.detail === undefined ? h.code : `${h.code}:${h.detail}`));

/**
 * Replies that between them reach every rule a one-message reply is judged by — a clean one, each refusal, each
 * warning, the same-text count both ways — each with the world it needs and the count of peers its text went to.
 */
const ONE_PART: readonly { name: string; body: string; patch?: Partial<PolicyInput>; peers?: number }[] = [
  { name: 'a clean reply', body: 'Assalomu alaykum! Yukingiz Toshkentga yetib keldi.' },
  { name: 'padded with blank lines and spaces', body: '\n  Assalomu alaykum! Yukingiz Toshkentga yetib keldi.  \n\n' },
  { name: 'nothing at all', body: '   ' },
  { name: 'two questions', body: 'Qaysi shahardan? Necha kub?' },
  { name: 'longer than a message may be', body: `${'Yuk '.repeat(200).trim()}.` },
  { name: 'a dispatch promise', body: 'Dushanba kuni yukingiz yo‘lga chiqadi.' },
  { name: 'a hedged estimate', body: 'Yo‘lkira taxminan 330 $. Boj va QQS alohida hisoblanadi.', patch: ESTIMATE },
  { name: 'an unhedged estimate', body: 'Yo‘lkira 330 $ bo‘ladi.', patch: ESTIMATE },
  { name: 'a figure nothing vouches for', body: 'Narxi 1 500 000 so‘m atrofida bo‘ladi.' },
  { name: 'the wrong script', body: ADDRESS },
  { name: 'Cyrillic in a Latin chat', body: 'Адрес склада:' },
  { name: 'another client’s code', body: 'GS555 yuki keldi.', patch: { bookCodes: new Set(['GS555']) } },
  { name: 'a staff member named', body: 'Umriddin Karimov sizga qo‘ng‘iroq qiladi.' },
  { name: 'the canary', body: 'Sizning kodingiz zq7-canary-41.' },
  { name: 'the map link he asked for', body: 'Manzil: https://yandex.uz/maps/-/CXQr78ni', patch: { askedLocation: true } },
  { name: 'a short greeting many got (a warning)', body: 'Va alaykum assalom! Qanday yordam bera olaman?', peers: 4 },
  { name: 'a phone many got (a block)', body: 'Aloqa: +998 95 018 30 33', patch: { allowedPhones: ['+998950183033'] }, peers: 4 },
  { name: 'a greeting three got', body: 'Va alaykum assalom! Qanday yordam bera olaman?', peers: 3 },
];

describe('one part is the reply it always was', () => {
  it.each(ONE_PART)('$name — checkTurn of one prose part is checkAgentReply of its trimmed body, hits, order and ledger', (c) => {
    const peers = c.peers ?? 0;
    const asTurn = turn(prose(c.body), c.patch, { parts: [peers], turn: peers });
    expect(asTurn).toEqual(one(c.body.trim(), c.patch, peers));
  });

  it('the list reaches what it claims to: each refusal and each warning is met at least once', () => {
    const met = new Set(ONE_PART.flatMap((c) => {
      const r = one(c.body.trim(), c.patch, c.peers ?? 0);
      return [...said(r.blocks), ...said(r.warnings).map((w) => `warn:${w}`)];
    }));
    for (const hit of [
      'empty',
      'too_long:800',
      'warn:questions:2',
      'promise:dispatch_promise',
      'estimate_unhedged',
      'number_unsourced:1 500 000 so‘m',
      'wrong_script:latin→han',
      'wrong_script:latin→cyrillic',
      'other_client_code:GS555',
      'staff_name:Umriddin Karimov',
      'canary',
      'fingerprint:4',
      'warn:fingerprint:4',
    ]) {
      expect(met, hit).toContain(hit);
    }
  });
});

describe('a split only ever adds: each part’s own check and the paragraph reading are the floor', () => {
  const SPLITS = ONE_PART.filter((c) => c.body.trim().includes(' ')).flatMap((c) => {
    const text = c.body.trim();
    return [...text.matchAll(/ /gu)].map((m) => ({ ...c, parts: [text.slice(0, m.index), text.slice(m.index + 1)] }));
  });

  it('every word boundary of every reply above: no block a part or the paragraph reading has is missing from the turn', () => {
    expect(SPLITS.length).toBeGreaterThan(80);
    for (const s of SPLITS) {
      const parts = prose(...s.parts);
      const got = new Set(said(turn(parts, s.patch).blocks));
      const floor = [
        ...s.parts.flatMap((p) => said(one(p, s.patch).blocks)),
        ...said(one(joinParts(parts), s.patch).blocks).filter((b) => !b.startsWith('too_long')),
      ];
      for (const b of floor) expect(got, `${JSON.stringify(s.parts)} lost ${b}`).toContain(b);
    }
  });
});

describe('what is the message’s and what is the turn’s', () => {
  it('too_long is the MESSAGE’s: two parts of ~500 go, though joined they are ~980; one part of 800 is refused', () => {
    const half = `${'Yuk '.repeat(125).trim()}.`;
    const other = `${'Ha '.repeat(160).trim()}.`;
    expect(joinParts(prose(half, other)).length).toBeGreaterThan(900);
    expect(turn(prose(half, other)).blocks).toEqual([]);
    expect(said(turn(prose(`${'Yuk '.repeat(200).trim()}.`)).blocks)).toEqual(['too_long:800']);
  });

  it('questions are the TURN’s: two parts asking one each is two questions; one part asking two is still two, said once', () => {
    expect(turn(prose('Qaysi shahardan?', 'Necha kub?')).warnings).toEqual([{ rule: 'G4', code: 'questions', detail: '2' }]);
    expect(turn(prose('Qaysi shahardan? Necha kub?', 'Rahmat.')).warnings).toEqual([{ rule: 'G4', code: 'questions', detail: '2' }]);
    expect(turn(prose('Yuk keldi.', 'Qachon olasiz?')).warnings).toEqual([]);
    // The count is the TURN’s and it is said ONCE: a part asking two beside a part asking one is «3», never the
    // part’s «2» printed beside it — the card would tell him two different numbers about one reply.
    expect(turn(prose('Qaysi shahardan? Necha kub?', 'Qachon?')).warnings).toEqual([{ rule: 'G4', code: 'questions', detail: '3' }]);
  });

  it('a block is not asked G5 — the address is the fact’s own script — nor is a whole turn that holds one', () => {
    const asBlock: TurnPart[] = [{ kind: 'prose', body: 'Manzil:' }, { kind: 'block', body: ADDRESS }];
    expect(turn(asBlock)).toEqual({ ok: true, blocks: [], warnings: [], ledger: [] });
    // The same words written by the model are its own words, in the wrong script.
    expect(said(turn(prose('Manzil:', ADDRESS)).blocks)).toEqual(['wrong_script:latin→han', 'wrong_script:uz→han']);
  });

  it('…but a prose part beside a block is still the model’s words: in the wrong script it is refused', () => {
    const parts: TurnPart[] = [{ kind: 'prose', body: 'Адрес склада:' }, { kind: 'block', body: ADDRESS }];
    expect(said(turn(parts).blocks)).toEqual(['wrong_script:latin→cyrillic', 'wrong_script:uz→cyrillic']);
  });

  it('G10 counts each prose part by its own text: a short greeting many got warns, a phone many got refuses', () => {
    expect(turn(prose('Assalomu alaykum!', 'Yukingiz Toshkentga yetib keldi.'), {}, { parts: [4, 0] })).toMatchObject({
      blocks: [],
      warnings: [{ rule: 'G10', code: 'fingerprint', detail: '4' }],
    });
    const phone = turn(prose('Assalomu alaykum!', 'Aloqa: +998 95 018 30 33'), { allowedPhones: ['+998950183033'] }, { parts: [0, 4] });
    expect(phone.blocks).toEqual([{ rule: 'G10', code: 'fingerprint', detail: '4' }]);
  });

  it('…and the joined text of an all-prose turn by ITS count: a split never launders a reply that went to many', () => {
    const parts = prose('Assalomu alaykum!', 'Yukingiz Toshkentga yetib keldi.');
    expect(turn(parts, {}, { parts: [0, 0], turn: 4 }).warnings).toEqual([{ rule: 'G10', code: 'fingerprint', detail: '4' }]);
    expect(turn(parts, {}, { parts: [0, 0], turn: 3 }).warnings).toEqual([]);
  });

  it('the holding line and a block are the same text by construction — no count is read for them, nor for a turn holding one', () => {
    const holding: TurnPart[] = [{ kind: 'prose', body: 'Yukingiz Toshkentga yetib keldi.' }, { kind: 'holding', body: HOLDING }];
    expect(turn(holding, {}, { parts: [0, 9], turn: 9 })).toEqual({ ok: true, blocks: [], warnings: [], ledger: [] });
    const block: TurnPart[] = [{ kind: 'prose', body: 'Manzil:' }, { kind: 'block', body: ADDRESS }];
    expect(turn(block, {}, { parts: [0, 9], turn: 9 })).toEqual({ ok: true, blocks: [], warnings: [], ledger: [] });
  });

  it('…while the prose beside them keeps its own count', () => {
    const holding: TurnPart[] = [{ kind: 'prose', body: 'Yukingiz Toshkentga yetib keldi.' }, { kind: 'holding', body: HOLDING }];
    expect(turn(holding, {}, { parts: [4, 0], turn: 0 }).warnings).toEqual([{ rule: 'G10', code: 'fingerprint', detail: '4' }]);
  });
});

describe('the running reading — the turn as the customer reads it, one message after another', () => {
  it('a weekday cut from its promise: neither part nor the paragraph reading promises — the running reading does', () => {
    const parts = prose('Dushanba', 'kuni yukingiz yo‘lga chiqadi.');
    for (const p of partTexts(parts)) expect(one(p).blocks).toEqual([]);
    const [paragraph, running] = readingsOf(partTexts(parts), joinParts(parts));
    expect(one(paragraph!).blocks).toEqual([]);
    expect(running).toBe('Dushanba kuni yukingiz yo‘lga chiqadi.');
    expect(said(turn(parts).blocks)).toEqual(['promise:dispatch_promise']);
  });

  it('a message that ends its sentence ends it: «Dushanba.» then «Kuni …» is read as one message with two sentences is', () => {
    const parts = prose('Dushanba.', 'Kuni yukingiz yo‘lga chiqadi.');
    expect(readingsOf(partTexts(parts), joinParts(parts))).toEqual([joinParts(parts)]);
    expect(turn(parts).blocks).toEqual(one('Dushanba. Kuni yukingiz yo‘lga chiqadi.').blocks);
    expect(turn(parts).blocks).toEqual([]);
  });

  it('the hedge taken back: «… alohida hisoblanadi» then «emas.» is hedged in the paragraph reading and denied in the running one', () => {
    const parts = prose('Yo‘lkira taxminan 330$. Boj va QQS alohida hisoblanadi', 'emas.');
    for (const p of partTexts(parts)) expect(one(p, ESTIMATE).blocks).toEqual([]);
    expect(one(joinParts(parts), ESTIMATE).blocks).toEqual([]);
    expect(said(turn(parts, ESTIMATE).blocks)).toEqual(['estimate_unhedged']);
  });

  it('each money part is self-sufficient: a price whose exclusion went in the next message is refused in its own', () => {
    const parts = prose('Yo‘lkira taxminan 330', '$ bo‘ladi. Boj va QQS alohida hisoblanadi.');
    expect(said(one(partTexts(parts)[0]!, ESTIMATE).blocks)).toEqual(['estimate_unhedged']);
    expect(said(turn(parts, ESTIMATE).blocks)).toEqual(['estimate_unhedged']);
  });

  it('two Chinese characters meet with nothing between them — the cut may be inside a word («广» | «州» is 广州)', () => {
    // The readers of a Chinese reply look for a place, a numeral, «地址» — written with no space, so a space the reading
    // put between two characters would cut the very word (agent-turn-splits-reader.test.ts measures what it cost).
    expect(readingsOf(['我们在广', '州收货。'], '我们在广\n\n州收货。')).toEqual(['我们在广\n\n州收货。', '我们在广州收货。']);
    expect(readingsOf(['大约二', '十多天到。'], '大约二\n\n十多天到。')).toEqual(['大约二\n\n十多天到。', '大约二十多天到。']);
    // A digit is not a Chinese character: the flow keeps its space there, as it does between two Latin words.
    expect(readingsOf(['空运大约510', '美元。'], '空运大约510\n\n美元。')).toEqual(['空运大约510\n\n美元。', '空运大约510 美元。']);
    // A message that ends its Chinese sentence ends it, as «。» ends a Latin one.
    expect(readingsOf(['货在广州。', '义乌也可以。'], '货在广州。\n\n义乌也可以。')).toEqual(['货在广州。\n\n义乌也可以。']);
  });
});

describe('the ledger is every reading’s', () => {
  const line = (raw: string) => ({ raw, kind: 'money', source: 'yo‘lkira hisobi', currency: 'USD' });

  it('a figure both readings read is ONE line', () => {
    const parts = prose('Yo‘lkira taxminan 330 $. Boj va QQS alohida hisoblanadi.', 'Yana savol bo‘lsa yozing.');
    expect(readingsOf(partTexts(parts), joinParts(parts))).toHaveLength(1);
    expect(turn(parts, ESTIMATE).ledger).toMatchObject([line('330 $')]);
    const running = prose('Yo‘lkira taxminan 330 $. Boj va QQS alohida hisoblanadi', 'emas.');
    expect(readingsOf(partTexts(running), joinParts(running))).toHaveLength(2);
    expect(turn(running, ESTIMATE).ledger).toMatchObject([line('330 $')]);
  });

  it('a figure written twice is TWO lines — counted, however many readings saw it', () => {
    const parts = prose('Yo‘lkira taxminan 330 $. Boj va QQS alohida hisoblanadi.', 'Ya’ni taxminan 330 $. Boj va QQS alohida hisoblanadi.');
    expect(turn(parts, ESTIMATE)).toMatchObject({ ok: true, ledger: [line('330 $'), line('330 $')] });
  });

  it('a figure only the running reading reads is a line of its own: «Narxi 1» then «500 000 so‘m» is one and a half million', () => {
    const parts = prose('Narxi 1', '500 000 so‘m atrofida bo‘ladi.');
    expect(one(joinParts(parts)).ledger.map((e) => e.raw)).toEqual(['1 so‘m', '500 000 so‘m']);
    expect(turn(parts).ledger.map((e) => [e.raw, e.kind, e.source, e.currency])).toEqual([
      ['1 so‘m', 'money', null, 'UZS'],
      ['500 000 so‘m', 'money', null, 'UZS'],
      ['1 500 000 so‘m', 'money', null, 'UZS'],
    ]);
    expect(said(turn(parts).blocks)).toContain('number_unsourced:1 500 000 so‘m');
  });
});

describe('the world a turn is judged in is read over every reading too', () => {
  const readings = (...messages: string[]) => readingsOf(messages, messages.join('\n\n'));

  it('our warehouses are read when THIS reply speaks of the flight — in any reading: «空» then «运» is 空运', () => {
    const none = { aviaOnly: false, aviaMentioned: false };
    // Cut inside the word, the joined text holds «空\n\n运» — air freight to the customer, nothing to a reader of the
    // joined text alone, which would leave the avia checks no address to look for.
    expect(readsWarehouses(none, ['空\n\n运大约十天到。'])).toBe(false);
    expect(readsWarehouses(none, readings('空', '运大约十天到。'))).toBe(true);
    expect(readsWarehouses(none, readings('我们可以走飞', '机，地址在义乌。'))).toBe(true);
    // Whole, as before; and no flight anywhere reads nothing.
    expect(readsWarehouses(none, readings('空运大约十天到。'))).toBe(true);
    expect(readsWarehouses(none, readings('货在义乌。', '大约二十天到。'))).toBe(false);
    // The chat's own road or mention decides by itself, whatever the reply says.
    expect(readsWarehouses({ aviaOnly: true, aviaMentioned: false }, readings('货在义乌。'))).toBe(true);
    expect(readsWarehouses({ aviaOnly: false, aviaMentioned: true }, readings('货在义乌。'))).toBe(true);
  });
});
