import { describe, expect, it } from 'vitest';
import {
  groupParties,
  lineKey,
  phoneKey,
  SHARED_PHONE_MAX,
  type CodeOnShelf,
  type PartyLine,
} from '@/modules/wms/issue/party';

/**
 * Which codes are ONE human being at the counter (docs/YUK-BERISH.md §2 and
 * §7, his 4a: «bir odamning hamma kodi bitta ekranda, bitta bosishda»).
 *
 * The cost of the two mistakes is not the same, and the cases below are
 * weighed by it: two codes shown apart is one more tap, while a stranger's
 * code folded into somebody's screen under «Hammasini berish» is that
 * stranger's cargo in the wrong car. So everything here that says «does NOT
 * join» matters more than what joins.
 */

/** The number nobody shares; every case names its own when it means one. */
const LONELY = '+998 93 111 22 33';

function code(clientCode: string, over: Partial<CodeOnShelf> = {}): CodeOnShelf {
  return {
    clientId: `id-${clientCode}`,
    code: clientCode,
    name: `Mijoz ${clientCode}`,
    boxes: 10,
    lines: [],
    phones: [],
    personId: null,
    personName: null,
    personPhones: [],
    ...over,
  };
}

/** Every number stands on as many cards as it does here: nobody's placeholder. */
const FEW = () => 2;

/** [codes of each party], in the order the screen draws them. */
const shape = (codes: readonly CodeOnShelf[], book: (key: string) => number = FEW) =>
  groupParties(codes, book).map((party) => party.codes.map((c) => c.code));

describe('a phone as a key', () => {
  it('is its last nine digits, however the office typed it', () => {
    for (const typed of ['+998 90 175-78-00', '998901757800', '(90) 175 78 00', '901757800', '8 90 175 78 00']) {
      expect([typed, phoneKey(typed)]).toEqual([typed, '901757800']);
    }
  });

  it('is nobody’s when it is too short to be one', () => {
    for (const typed of ['', '—', 'yoq', '12345', '90 175 78 0']) expect([typed, phoneKey(typed)]).toEqual([typed, null]);
  });
});

describe('a line’s key', () => {
  it('keeps the truck, no truck and the crate apart', () => {
    const keys = [
      lineKey('lot', null),
      lineKey('lot', 'truck'),
      lineKey('lot', null, 'crate'),
      lineKey('lot', 'truck', 'crate'),
      lineKey('lot', 'crate'),
    ];
    expect(new Set(keys).size).toBe(5);
    // «No crate» said and unsaid is one line — the return page files by lot and truck alone.
    expect(lineKey('lot', 'truck')).toBe(lineKey('lot', 'truck', null));
  });
});

describe('codes → people at the counter', () => {
  it('an empty shelf is nobody', () => {
    expect(groupParties([], FEW)).toEqual([]);
  });

  it('the person record decides first: three names, no number in common, one human being', () => {
    const [party, ...others] = groupParties(
      [
        code('GS555', { name: 'Yolchi', boxes: 700, personId: 'p1', personName: 'Yolchi aka', phones: [LONELY] }),
        code('GS777', { name: 'Bekzod', boxes: 400, personId: 'p1', personName: 'Yolchi aka', phones: ['901112233'] }),
        code('GS5564', { name: '', boxes: 5, personId: 'p1', personName: 'Yolchi aka' }),
      ],
      FEW,
    );
    expect(others).toEqual([]);
    expect(party).toMatchObject({
      sure: true,
      name: 'Yolchi aka',
      boxes: 1105,
      phones: [LONELY, '901112233'],
      codes: [
        { code: 'GS555', boxes: 700 },
        { code: 'GS777', boxes: 400 },
        { code: 'GS5564', boxes: 5 },
      ],
    });
  });

  it('codes with no person are never one party for having none', () => {
    // `null === null` is the trap: keyed on «no person», every ungrouped
    // customer of the warehouse folds into one row with one button.
    expect(shape([code('GS1', { boxes: 3 }), code('GS2', { boxes: 2 }), code('GS3', { boxes: 1 })])).toEqual([
      ['GS1'],
      ['GS2'],
      ['GS3'],
    ]);
  });

  it('two codes on one number stand on one screen, whoever typed it how', () => {
    expect(
      shape([
        code('GS444', { boxes: 9, phones: ['+998 90 175-78-00'] }),
        code('GS555', { boxes: 8, phones: ['(90) 175 78 00'] }),
        code('GS666', { boxes: 7, phones: [LONELY] }),
      ]),
    ).toEqual([['GS444', 'GS555'], ['GS666']]);
  });

  it('a number too short to be a phone joins nobody', () => {
    expect(shape([code('GS1', { boxes: 2, phones: ['12345'] }), code('GS2', { boxes: 1, phones: ['12345'] })])).toEqual([
      ['GS1'],
      ['GS2'],
    ]);
  });

  it('one card carrying one number twice is one customer, not a pair of himself', () => {
    const parties = groupParties([code('GS1', { phones: ['+998 90 175-78-00', '901757800'] })], FEW);
    expect(parties).toHaveLength(1);
    expect(parties[0]).toMatchObject({ boxes: 10, sure: true, phones: ['+998 90 175-78-00'] });
    expect(parties[0]!.codes.map((c) => c.code)).toEqual(['GS1']);
  });

  it('joins by a number shared DIRECTLY, never through a third code', () => {
    // A–B share one number, B–C another: A and C have never been seen
    // together, so C waits on his own row — whichever order the rows came in.
    const a = code('GS1', { boxes: 3, phones: ['901000001'] });
    const b = code('GS2', { boxes: 2, phones: ['901000001', '909999999'] });
    const c = code('GS3', { boxes: 1, phones: ['909999999'] });
    for (const order of [
      [a, b, c],
      [c, b, a],
      [b, c, a],
    ]) {
      expect(shape(order)).toEqual([['GS1', 'GS2'], ['GS3']]);
    }
  });

  it('the number more codes share speaks first', () => {
    // GS2 stands on both numbers; three codes outvote two, though the pair's
    // number is the smaller one and its rows arrived first.
    expect(
      shape([
        code('GS1', { boxes: 1, phones: ['901000001'] }),
        code('GS2', { boxes: 9, phones: ['901000001', '909999999'] }),
        code('GS3', { boxes: 8, phones: ['909999999'] }),
        code('GS4', { boxes: 7, phones: ['909999999'] }),
      ]),
    ).toEqual([['GS2', 'GS3', 'GS4'], ['GS1']]);
  });
});

describe('a code nobody grouped, beside a person somebody did', () => {
  const yolchi = (clientCode: string, over: Partial<CodeOnShelf> = {}) =>
    code(clientCode, { personId: 'p1', personName: 'Yolchi', ...over });
  const bekzod = (clientCode: string, over: Partial<CodeOnShelf> = {}) =>
    code(clientCode, { personId: 'p2', personName: 'Bekzod', ...over });

  it('joins the ONE person its number leads to — by a code’s number or by the person’s own', () => {
    expect(
      shape([yolchi('GS1', { boxes: 5, phones: ['901757800'] }), code('GS2', { boxes: 4, phones: ['+998901757800'] })]),
    ).toEqual([['GS1', 'GS2']]);
    expect(
      shape([yolchi('GS1', { boxes: 5, personPhones: ['901757800'] }), code('GS2', { boxes: 4, phones: ['901757800'] })]),
    ).toEqual([['GS1', 'GS2']]);
  });

  it('a number that leads to TWO people says nothing: the code stands alone', () => {
    expect(
      shape([
        yolchi('GS1', { boxes: 5, phones: ['901757800'] }),
        bekzod('GS2', { boxes: 4, phones: ['901757800'] }),
        code('GS3', { boxes: 3, phones: ['901757800'] }),
      ]),
    ).toEqual([['GS1'], ['GS2'], ['GS3']]);
  });

  it('…and so do two numbers of its own that lead to two people', () => {
    expect(
      shape([
        yolchi('GS1', { boxes: 5, phones: ['901000001'] }),
        bekzod('GS2', { boxes: 4, phones: ['909999999'] }),
        code('GS3', { boxes: 3, phones: ['901000001', '909999999'] }),
      ]),
    ).toEqual([['GS1'], ['GS2'], ['GS3']]);
  });

  it('two people somebody grouped apart are never merged by a number they share', () => {
    // A husband's and a wife's codes on one phone: the office said two.
    expect(
      shape([yolchi('GS1', { boxes: 5, phones: ['901757800'] }), bekzod('GS2', { boxes: 4, phones: ['901757800'] })]),
    ).toEqual([['GS1'], ['GS2']]);
  });
});

describe('a placeholder number', () => {
  const pair = [code('GS1', { boxes: 2, phones: ['900000000'] }), code('GS2', { boxes: 1, phones: ['900000000'] })];

  it('is counted over the BOOK: two codes here, forty cards in the book — two strangers', () => {
    expect(SHARED_PHONE_MAX).toBe(8);
    const asked: string[] = [];
    const book = (n: number) => (key: string) => {
      asked.push(key);
      return n;
    };
    expect(shape(pair, book(40))).toEqual([['GS1'], ['GS2']]);
    expect(shape(pair, book(9))).toEqual([['GS1'], ['GS2']]);
    // Eight codes on one number is still a family with many brands.
    expect(shape(pair, book(8))).toEqual([['GS1', 'GS2']]);
    // The book is asked by the key it is grouped by, never by what was typed.
    expect(new Set(asked)).toEqual(new Set(['900000000']));
  });

  it('does not lead to a person either', () => {
    const codes = [
      code('GS1', { boxes: 2, personId: 'p1', personName: 'Yolchi', phones: ['900000000'] }),
      code('GS2', { boxes: 1, phones: ['900000000'] }),
    ];
    expect(shape(codes, () => 40)).toEqual([['GS1'], ['GS2']]);
    expect(shape(codes, () => 8)).toEqual([['GS1', 'GS2']]);
  });

  it('is judged number by number: the real one still joins what the placeholder does not', () => {
    const codes = [
      code('GS1', { boxes: 3, phones: ['900000000', '901757800'] }),
      code('GS2', { boxes: 2, phones: ['901757800'] }),
      code('GS3', { boxes: 1, phones: ['900000000'] }),
    ];
    expect(shape(codes, (key) => (key === '900000000' ? 40 : 2))).toEqual([['GS1', 'GS2'], ['GS3']]);
  });

  it('is still PRINTED beside its code — it only stops deciding who is who', () => {
    expect(groupParties(pair, () => 40).map((party) => party.phones)).toEqual([['900000000'], ['900000000']]);
  });
});

describe('«sure» — may ONE press fill every code of this screen', () => {
  const PHONE = '901757800';
  const sure = (codes: readonly CodeOnShelf[]) => {
    const parties = groupParties(codes, FEW);
    // The question only exists where the codes stand together.
    expect(parties).toHaveLength(1);
    return parties[0]!.sure;
  };

  it('one code is always itself', () => {
    expect(sure([code('GS1', { name: '' })])).toBe(true);
  });

  it('one number AND one name — spacing and case apart', () => {
    expect(
      sure([code('GS1', { name: 'Bobur  Karimov', phones: [PHONE] }), code('GS2', { name: ' bobur karimov ', phones: [PHONE] })]),
    ).toBe(true);
  });

  it('one number and two names is a broker’s phone on two strangers’ cards', () => {
    expect(sure([code('GS1', { name: 'Bobur', phones: [PHONE] }), code('GS2', { name: 'Yolchi', phones: [PHONE] })])).toBe(false);
  });

  it('two cards nobody named are not one name', () => {
    expect(sure([code('GS1', { name: '', phones: [PHONE] }), code('GS2', { name: '  ', phones: [PHONE] })])).toBe(false);
  });

  it('nor is a code typed where the name should be', () => {
    // The import wrote «GS1» as the name of two cards: it names a card, not a person.
    expect(sure([code('GS1', { name: 'gs1', phones: [PHONE] }), code('GS2', { name: 'GS1', phones: [PHONE] })])).toBe(false);
  });

  it('a person’s own codes are his; a stranger’s code that joined by the number un-does it', () => {
    const his = [
      code('GS1', { name: 'Yolchi', personId: 'p1', personName: 'Yolchi', phones: [PHONE] }),
      code('GS2', { name: 'Do‘kon', personId: 'p1', personName: 'Yolchi' }),
    ];
    expect(sure(his)).toBe(true);
    expect(sure([...his, code('GS3', { name: 'Bekzod', phones: [PHONE] })])).toBe(false);
  });

  it('…unless that code carries the person’s very name', () => {
    expect(
      sure([
        code('GS1', { name: 'Yolchi', personId: 'p1', personName: 'Yolchi', phones: [PHONE] }),
        code('GS2', { name: 'Yolchi', phones: [PHONE] }),
      ]),
    ).toBe(true);
  });
});

describe('what the row says', () => {
  it('prints the person’s name; without one the biggest code that HAS a name; else its code', () => {
    const PHONE = '901757800';
    const name = (codes: readonly CodeOnShelf[]) => groupParties(codes, FEW)[0]!.name;
    expect(name([code('GS1', { boxes: 1, name: 'Bobur', phones: [PHONE] }), code('GS2', { boxes: 9, name: 'Yolchi', phones: [PHONE] })])).toBe(
      'Yolchi',
    );
    expect(name([code('GS1', { boxes: 1, name: ' Bobur ', phones: [PHONE] }), code('GS2', { boxes: 9, name: ' ', phones: [PHONE] })])).toBe(
      'Bobur',
    );
    expect(name([code('GS7', { name: '' })])).toBe('GS7');
    // A person record with a blank name names nobody.
    expect(name([code('GS7', { name: 'Bobur', personId: 'p1', personName: '  ' })])).toBe('Bobur');
  });

  it('puts the person’s own number first and prints each number once', () => {
    const [party] = groupParties(
      [
        code('GS1', { boxes: 2, phones: ['901757800', '', ' 12345 '], personId: 'p1', personName: 'Y', personPhones: ['+998 97 700 00 00'] }),
        code('GS2', { boxes: 1, phones: ['+998 (90) 175-78-00', '977000000', '12345'], personId: 'p1', personName: 'Y' }),
      ],
      FEW,
    );
    expect(party!.phones).toEqual(['+998 97 700 00 00', '901757800', '12345']);
  });

  it('is keyed by its smallest id, whoever is biggest today', () => {
    // The key holds an unanswered press in the phone's storage: a carton more
    // on another code must not make it a different person.
    const both = (a: number, b: number) =>
      groupParties(
        [
          code('GS1', { clientId: 'b', boxes: a, phones: ['901757800'] }),
          code('GS2', { clientId: 'a', boxes: b, phones: ['901757800'] }),
        ],
        FEW,
      )[0]!.key;
    expect([both(1, 9), both(9, 1)]).toEqual(['a', 'a']);
  });

  it('carries every code’s own lines, and nothing the counter must not see', () => {
    const line: PartyLine = { key: 'l||', lotId: 'l', truckId: null, crateId: null, crateCode: null, letter: 'A', zh: '键盘', ru: null, n: 10 };
    const [party] = groupParties([code('GS1', { lines: [line] })], FEW);
    expect(party!.codes).toEqual([{ clientId: 'id-GS1', code: 'GS1', name: 'Mijoz GS1', boxes: 10, lines: [line] }]);
  });

  it('orders people by cartons, then by code — and leaves the rows it was given alone', () => {
    const codes = [code('GS3', { boxes: 5 }), code('GS2', { boxes: 5 }), code('GS1', { boxes: 1 }), code('GS4', { boxes: 50 })];
    const before = structuredClone(codes);
    expect(shape(codes)).toEqual([['GS4'], ['GS2'], ['GS3'], ['GS1']]);
    expect(codes).toEqual(before);
  });
});
