import { describe, expect, it } from 'vitest';
import {
  countedLots,
  EMPTY_DRAFT,
  lineState,
  readTruckDraft,
  sentOf,
  toldLots,
  typeLine,
  type DraftLine,
  type TruckLot,
} from '@/modules/wms/issue/truck-count';

/**
 * The keeper counts a truck in (docs/YUK-BERISH.md §5, §7; his 6a). A number
 * typed here is «how many of what is still ABOARD came off now», and the one
 * confirm before the press must name what stays aboard — an accepted number is
 * never lowered, so whatever this arithmetic says wrong is said for good.
 */
function lot(lotId: string, awaiting: number, over: Partial<TruckLot> = {}): TruckLot {
  return { lotId, label: lotId, sub: null, zh: '键盘', ru: null, departed: awaiting, arrived: 0, awaiting, ...over };
}
/** A number typed while the page said «{base} qabul qilingan». */
const typed = (text: string, base = 0): DraftLine => ({ text, base });
const lines = (counts: Record<string, string>) => Object.fromEntries(Object.entries(counts).map(([id, text]) => [id, typed(text)]));
const problem = (row: Pick<TruckLot, 'arrived' | 'awaiting'>, text: string) => {
  const state = lineState(row, typed(text, row.arrived));
  return state.kind === 'typed' ? state.problem : state.kind;
};

describe('what is wrong with a number', () => {
  it('nothing about a part of the lot or all of it, and an empty box is no line', () => {
    expect(lineState(lot('a', 450), undefined)).toEqual({ kind: 'empty' });
    for (const text of ['', ' ']) expect([text, problem(lot('a', 450), text)]).toEqual([text, 'empty']);
    for (const text of ['0', '1', '450']) expect([text, problem(lot('a', 450), text)]).toEqual([text, null]);
  });

  it('more than is aboard is the office’s to write (his 0112 Q3), never the keeper’s', () => {
    expect(problem(lot('a', 450), '451')).toBe('over');
    // Measured against what is still ABOARD, not against what departed: 400
    // of these 450 came off an hour ago.
    expect(problem(lot('a', 50, { departed: 450, arrived: 400 }), '51')).toBe('over');
    expect(problem(lot('a', 50, { departed: 450, arrived: 400 }), '50')).toBeNull();
    expect(problem(lot('a', 0), '1')).toBe('over');
  });

  it('text that is no whole number is asked about, not rounded', () => {
    for (const text of ['1 000', '45,5', '45.5', '-3', '4 5', 'abc', '1000000', '45 ta']) {
      expect([text, problem(lot('a', 9_999_999), text)]).toEqual([text, 'not_a_number']);
    }
  });
});

describe('the lines one press counts in', () => {
  it('are the ones with a number on them, and only those', () => {
    expect(countedLots([], {})).toEqual([]);
    expect(countedLots([], lines({ a: '5' }))).toEqual([]);
    expect(countedLots([lot('a', 5), lot('b', 5)], {})).toEqual([]);
    expect(
      countedLots(
        [lot('a', 5), lot('b', 5), lot('c', 5), lot('d', 5), lot('e', 5)],
        lines({ a: '', b: '0', c: '1 0', d: '5', zz: '3' }),
      ).map((row) => [row.lot.lotId, row.n, row.short]),
    ).toEqual([['d', 5, 0]]);
    // Refused beside its box, it must not ride into the confirm as 45.5, −3, a thousand or 46 of 45.
    for (const text of ['45.5', '45,5', '-3', '1e3', '0x10', '5001']) {
      expect([text, countedLots([lot('a', 5000)], lines({ a: text }))]).toEqual([text, []]);
    }
  });

  it('lead with the biggest shortfall: the confirm is read from the top', () => {
    const rows = countedLots(
      [lot('GS1-A', 10), lot('GS2-A', 450), lot('GS3-A', 30), lot('GS0-A', 10)],
      lines({ 'GS1-A': '10', 'GS2-A': '400', 'GS3-A': '27', 'GS0-A': '10' }),
    );
    expect(rows.map((row) => [row.lot.label, row.n, row.short])).toEqual([
      ['GS2-A', 400, 50],
      ['GS3-A', 27, 3],
      ['GS0-A', 10, 0],
      ['GS1-A', 10, 0],
    ]);
  });

  it('leaves the list the page draws alone', () => {
    const lots = [lot('b', 5), lot('a', 50)];
    countedLots(lots, lines({ a: '1', b: '5' }));
    expect(lots.map((row) => row.lotId)).toEqual(['b', 'a']);
  });
});

describe('the number the count door is told', () => {
  it('is the lot’s TOTAL: what already came off plus what came off now', () => {
    // The office’s door takes a total, and the phone’s scans are in it: 45
    // sent as «45» about a lot 400 of which arrived would be «take 355 back».
    const part = lot('a', 50, { departed: 450, arrived: 400 });
    const [row] = countedLots([part], { a: typed('45', 400) });
    expect(row).toMatchObject({ n: 45, short: 5 });
    expect(sentOf(row!, 'p')).toEqual({ target: 445, seen: 400, pressId: 'p', n: 45 });
    expect(sentOf(countedLots([lot('a', 450)], lines({ a: '450' }))[0]!, 'p').target).toBe(450);
  });
});

describe('the page moves under a number', () => {
  const now = lot('a', 43, { departed: 50, arrived: 7 });

  it('a number typed over «5 qabul qilingan» is not added to 7', () => {
    /**
     * The blocker of the review (KEEP-1): 2 typed over 5, pressed, the answer
     * lost, the page refreshed to 7 — and the «2» still standing in its box
     * was pressed again as 9. Two cartons that never came off the truck.
     */
    expect(lineState(now, typed('2', 5))).toEqual({ kind: 'moved', text: '2' });
    expect(countedLots([now], { a: typed('2', 5) })).toEqual([]);
    expect(lineState(now, typed('2', 7))).toMatchObject({ kind: 'typed', n: 2, problem: null });
  });

  it('a press with no answer is repeated word for word, and never counted beside', () => {
    const sent = { target: 7, seen: 5, pressId: 'p1', n: 2 };
    expect(lineState(now, { text: '2', base: 5, sent })).toEqual({ kind: 'sent', sent });
    expect(countedLots([now], { a: { text: '2', base: 7, sent } })).toEqual([]);
  });
});

describe('typing while a run is still being answered (review of the fixes, SCR-3)', () => {
  const page = [lot('a', 60), lot('b', 5)];

  it('an answered line is drawn as the SERVER left it, not as the page read it', () => {
    /**
     * Ten of sixty accepted, the page still saying «60 aboard, 0 accepted» —
     * the next pallet’s number was measured against that and thrown away when
     * the fresh page landed.
     */
    const [a, b] = toldLots(page, { a: { arrived: 10, at: 200 } }, 100);
    expect([a!.arrived, a!.awaiting, a!.departed]).toEqual([10, 50, 60]);
    expect(b).toBe(page[1]);
    // The number typed now says «more than ten», and the fresh page agrees.
    const next = typeLine(undefined, a!, '45');
    expect(lineState(lot('a', 50, { departed: 60, arrived: 10 }), next)).toMatchObject({ kind: 'typed', n: 45, short: 5 });
  });

  it('a page read AFTER the answer wins, whatever the phone remembers — an office may have taken some back', () => {
    const fresh = [lot('a', 55, { departed: 60, arrived: 5 })];
    expect(toldLots(fresh, { a: { arrived: 10, at: 200 } }, 300)[0]).toBe(fresh[0]);
    expect(toldLots(fresh, { a: { arrived: 10, at: 200 } }, 200)[0]).toBe(fresh[0]);
  });

  it('a digit typed after the page moved goes on with the number, and the line asks', () => {
    // «4», the page refreshed by somebody else’s six, «45»: not «5».
    const began = typeLine(undefined, { arrived: 0 }, '4');
    const went = typeLine(began, { arrived: 6 }, '45');
    expect(went).toEqual({ text: '45', base: 0 });
    expect(lineState(lot('a', 54, { arrived: 6 }), went)).toEqual({ kind: 'moved', text: '45' });
    // Another number typed in its place is about the truck as it is drawn.
    expect(typeLine(went, { arrived: 6 }, '3')).toEqual({ text: '3', base: 6 });
    expect(typeLine(typeLine(went, { arrived: 6 }, ''), { arrived: 6 }, '45')).toEqual({ text: '45', base: 6 });
  });
});

describe('what the phone kept', () => {
  it('comes back as it was, its unanswered press included', () => {
    const draft = {
      lines: { a: typed('45', 400), b: { ...typed('2', 5), sent: { target: 7, seen: 5, pressId: 'p1', n: 2 } } },
      crates: ['c1'],
      finishOwed: true,
    };
    expect(readTruckDraft(JSON.stringify(draft))).toEqual(draft);
  });

  it('a value of another shape is nothing kept — last week’s draft had bare numbers', () => {
    for (const raw of [null, '', 'x', '5', '[]', '{"counts":{"a":"45"},"crates":[]}', '{"lines":{"a":"45"}}', '{"lines":{"a":{"text":"4"}},"crates":[1]}']) {
      expect([raw, readTruckDraft(raw)]).toEqual([raw, EMPTY_DRAFT]);
    }
  });
});
