import { describe, expect, it } from 'vitest';
import {
  addScan,
  allFilled,
  clearLines,
  dropPending,
  dropScans,
  fillLines,
  keepCount,
  keepPending,
  lineCount,
  lineProblem,
  lineText,
  moveRest,
  NOTHING_TYPED,
  pendingOf,
  pressGroups,
  pressTotals,
  readPending,
  restOnAnotherLine,
  searchMarkings,
  searchOwners,
  searchParties,
  searchTrucks,
  sendingOf,
  sendingWritten,
  settlePress,
  shelfAfter,
  typeCount,
  typedNumber,
  type ScannedBox,
  type Typed,
} from '@/modules/wms/issue/counter-state';
import type { IssueParty, PartyLine } from '@/modules/wms/issue/party';

/**
 * The counter's arithmetic (docs/YUK-BERISH.md §3, §7). A number on this
 * screen is cartons put into a customer's car, so the two mistakes that
 * matter are a number the keeper did not type and a number the screen quietly
 * read as another one — every «not a number» here is one of those.
 */

function line(key: string, n: number, over: Partial<PartyLine> = {}): PartyLine {
  return { key, lotId: `lot-${key}`, truckId: null, crateId: null, crateCode: null, letter: 'A', zh: '键盘', ru: null, n, ...over };
}
const box = (seq: number, out = false): ScannedBox => ({ id: `id-${seq}`, code: `B${seq}`, out });
const typed = (counts: Record<string, string>, scans: Record<string, ScannedBox[]> = {}): Typed => ({ counts, scans, base: {} });
/** The line a number is typed on, where only its key matters: plenty stands there. */
const at = (key: string) => line(key, 450);

describe('a typed number', () => {
  it('an empty box is nobody’s cartons, and so is a zero', () => {
    for (const text of [undefined, '', '   ', '0', '000']) expect([text, typedNumber(text)]).toEqual([text, 0]);
  });

  it('is what was typed, spaces around it apart', () => {
    expect(typedNumber('450')).toBe(450);
    expect(typedNumber(' 45 ')).toBe(45);
    expect(typedNumber('007')).toBe(7);
    expect(typedNumber('999999')).toBe(999_999);
  });

  it('and everything else is a question, never a guess', () => {
    // «1 000» read as 1000 and «45,5» read as 45 are both numbers nobody
    // typed; a minus sign and a phone number pasted by mistake are not counts.
    for (const text of ['1 000', '1,000', '1.000', '45,5', '45.5', '-3', '+3', '4 5', '1e3', '0x10', 'abc', '45 ta', '١٢', '1000000', '998901757800', 'NaN', 'Infinity']) {
      expect([text, typedNumber(text)]).toEqual([text, null]);
    }
  });
});

describe('typed or scanned — never both', () => {
  it('the number typed is the number; where nobody typed, what the scanner read', () => {
    const three = [box(1), box(2), box(3)];
    expect(lineCount(typed({ a: '450' }, { a: three }), 'a')).toBe(450);
    expect(lineCount(typed({ a: '3' }, { a: three }), 'a')).toBe(3);
    expect(lineCount(typed({ a: '2' }, { a: three }), 'a')).toBe(2);
    expect(lineCount(typed({}, { a: three }), 'a')).toBe(3);
    expect(lineCount(NOTHING_TYPED, 'a')).toBe(0);
    expect([lineText(typed({}, { a: three }), 'a'), lineText(typed({ a: '4 5' }, { a: three }), 'a'), lineText(NOTHING_TYPED, 'a')]).toEqual(['3', '4 5', '']);
  });

  it('45 typed and those very 45 scanned is 45, and the forty-sixth is 46', () => {
    let now = typeCount(NOTHING_TYPED, at('a'), '3');
    for (const n of [1, 2, 3]) now = addScan(now, at('a'), box(n)).typed;
    expect(lineCount(now, 'a')).toBe(3);
    now = addScan(now, at('a'), box(4)).typed;
    expect([lineCount(now, 'a'), lineText(now, 'a')]).toEqual([4, '4']);
  });

  it('typing «8» by way of an empty box after twelve scans is 8 — not 18, not 12', () => {
    /**
     * Reproduced on the screen (review KEEP-13): the emptied box went on
     * showing «12», so the keeper's 8 was appended to a number he had deleted.
     */
    let now = typed({}, { a: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => box(n)) });
    now = typeCount(now, at('a'), '1');
    now = typeCount(now, at('a'), '');
    expect([lineText(now, 'a'), lineCount(now, 'a')]).toEqual(['', 0]);
    now = typeCount(now, at('a'), '8');
    expect([lineText(now, 'a'), lineCount(now, 'a')]).toEqual(['8', 8]);
  });

  it('text that is no number stays a question whatever the scanner read', () => {
    expect(lineCount(typed({ a: '4 5' }, { a: [box(1)] }), 'a')).toBeNull();
  });

  it('a scan raises its own line and no other', () => {
    const step = addScan(typed({ b: '7' }), at('a'), box(1));
    expect(step.repeated).toBe(false);
    expect([lineCount(step.typed, 'a'), lineCount(step.typed, 'b')]).toEqual([1, 7]);
  });

  it('the same sticker twice is said, and counted once', () => {
    const once = addScan(NOTHING_TYPED, at('a'), box(1)).typed;
    const twice = addScan(once, at('a'), box(1));
    expect(twice).toEqual({ typed: once, repeated: true });
    expect(lineCount(twice.typed, 'a')).toBe(1);
  });

  it('a LOWER number typed after the scans is the person’s correction', () => {
    const scanned = typed({}, { a: [box(1), box(2), box(3)] });
    expect(lineCount(typeCount(scanned, at('a'), '2'), 'a')).toBe(2);
    // …and a zero takes them all back.
    expect(lineCount(typeCount(scanned, at('a'), '0'), 'a')).toBe(0);
  });

  it('typing keeps the scans — «1» is on the way to «120» — and an emptied box takes them', () => {
    const scanned = typed({}, { a: [box(1), box(2), box(3)], b: [box(9)] });
    let now = scanned;
    for (const text of ['1', '12', '120']) now = typeCount(now, at('a'), text);
    // Cut at the first digit, the press named one carton of the three held.
    expect(pressGroups(now, [{ clientId: 'one', lines: [line('a', 450)] }])[0]!.lines[0]).toMatchObject({ n: 120, boxIds: ['id-1', 'id-2', 'id-3'] });
    expect(typeCount(scanned, at('a'), '4 5').scans.a).toHaveLength(3);
    expect(typeCount(scanned, at('a'), ' ')).toEqual({ counts: {}, scans: { b: [box(9)] }, base: {} });
  });

  it('a carton read after a correction is one more than the correction', () => {
    // Twelve read, «8 ta» typed, one more in the hand: nine — and only the last
    // one is known to be going.
    const twelve = typed({}, { a: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => box(n)) });
    const now = addScan(typeCount(twelve, at('a'), '8'), at('a'), box(13)).typed;
    expect(lineCount(now, 'a')).toBe(9);
    expect(pressGroups(now, [{ clientId: 'one', lines: [line('a', 450)] }])[0]!.lines[0]).toMatchObject({ n: 9, boxIds: ['id-13'] });
  });

  it('cartons the server says are not here leave the names, the typed number stays', () => {
    const now = dropScans(typed({ a: '5' }, { a: [box(1), box(2)], b: [box(3)] }), ['id-1', 'id-3', '']);
    expect(now).toEqual({ counts: { a: '5' }, scans: { a: [box(2)], b: [] }, base: {} });
    // Nobody typed: the number is the names that are left.
    expect(lineCount(dropScans(typed({}, { a: [box(1), box(2)] }), ['id-1']), 'a')).toBe(1);
  });

  it('typing changes a copy: what React still holds is not moved under it', () => {
    const before = typed({ a: '1' }, { a: [box(1), box(2)] });
    const kept = structuredClone(before);
    typeCount(before, at('a'), '0');
    addScan(before, at('a'), box(3));
    fillLines(before, [line('a', 9)]);
    clearLines(before, [line('a', 9)]);
    expect(before).toEqual(kept);
    expect(NOTHING_TYPED).toEqual({ counts: {}, scans: {}, base: {} });
  });
});

describe('what is wrong with a line', () => {
  const said = (text: string, scans: ScannedBox[] = []) => lineProblem(typed({ a: text }, { a: scans }), line('a', 45));

  it('says nothing about an empty box, the full number or a part of it', () => {
    expect([said(''), said('0'), said('45'), said('1')]).toEqual([null, null, null, null]);
  });

  it('says «too many» above what stands here — 46 of 45 is a question, not a 45', () => {
    expect([said('46'), said('999999')]).toEqual(['too_many', 'too_many']);
  });

  it('says «not a number» before anything else', () => {
    expect([said('1 000'), said('45,5'), said('-3'), said('9999999')]).toEqual(['not_a_number', 'not_a_number', 'not_a_number', 'not_a_number']);
  });

  it('hears it from the scanner too: cartons the books already gave out come on top of the shelf', () => {
    // Two are left of the lot and the keeper reads three stickers — a bare
    // count took one of these on paper. The books cannot give a third.
    expect(lineProblem(typed({}, { a: [box(1), box(2), box(3, true)] }), line('a', 2))).toBe('too_many');
  });
});

describe('«Hammasi»', () => {
  const a = line('a', 45);
  const b = line('b', 5);

  it('fills what it was given and touches nothing else', () => {
    const next = fillLines(typed({ a: '1 000', c: '7' }), [a, b]);
    expect(next.counts).toEqual({ a: '45', b: '5', c: '7' });
    expect([allFilled(next, [a]), allFilled(next, [a, b]), allFilled(next, [a, b, line('c', 9)])]).toEqual([true, true, false]);
  });

  it('pressed again takes the numbers AND the scans of those lines back', () => {
    const full = typed({ a: '45', b: '5' }, { a: [box(1)], b: [box(2)] });
    expect(clearLines(full, [a])).toEqual({ counts: { b: '5' }, scans: { b: [box(2)] }, base: {} });
  });

  it('nothing is not «everything»', () => {
    // An empty list answering «filled» would draw a pressed button over a truck with no lines.
    expect(allFilled(typed({ a: '45' }), [])).toBe(false);
    expect(allFilled(NOTHING_TYPED, [a])).toBe(false);
    expect(allFilled(typed({ a: '46' }), [a])).toBe(false);
    expect(allFilled(typed({ a: 'x' }), [a])).toBe(false);
    // Forty-five scanned one by one is all of them as well.
    expect(allFilled(typed({}, { b: [1, 2, 3, 4, 5].map((n) => box(n)) }), [b])).toBe(true);
    expect(fillLines(NOTHING_TYPED, [])).toEqual(NOTHING_TYPED);
    expect(clearLines(full(), [])).toEqual(full());
    function full(): Typed {
      return typed({ a: '45' }, { a: [box(1)] });
    }
  });
});

describe('what the press posts', () => {
  const a = line('a', 450, { lotId: 'L1', truckId: 'T1' });
  const b = line('b', 45, { lotId: 'L1', truckId: null });
  const crate = line('c', 10, { lotId: 'L2', truckId: 'T1', crateId: 'C1', crateCode: 'CR-1' });

  it('a group per code, a line per number, with «N ta bor» as the screen drew it', () => {
    expect(
      pressGroups(typed({ a: '45', c: '10' }), [
        { clientId: 'one', lines: [a, b, crate] },
        { clientId: 'two', lines: [line('d', 3)] },
      ]),
    ).toEqual([
      {
        clientId: 'one',
        lines: [
          { lotId: 'L1', truckId: 'T1', crateId: null, n: 45, seen: 450, boxIds: [] },
          { lotId: 'L2', truckId: 'T1', crateId: 'C1', n: 10, seen: 10, boxIds: [] },
        ],
      },
    ]);
  });

  it('nothing typed posts nothing: no empty groups for the server to refuse', () => {
    expect(pressGroups(NOTHING_TYPED, [{ clientId: 'one', lines: [a] }])).toEqual([]);
    expect(pressGroups(typed({ a: '0' }), [{ clientId: 'one', lines: [a] }])).toEqual([]);
    expect(pressGroups(typed({ a: '45' }), [])).toEqual([]);
    expect(pressGroups(typed({ a: '45' }), [{ clientId: 'one', lines: [] }])).toEqual([]);
  });

  it('text that is no number posts no line of its own', () => {
    expect(pressGroups(typed({ a: '1 000', b: '2' }), [{ clientId: 'one', lines: [a, b] }])[0]!.lines).toEqual([
      { lotId: 'L1', truckId: null, crateId: null, n: 2, seen: 45, boxIds: [] },
    ]);
  });

  it('names the cartons somebody held, never more of them than it counts', () => {
    const scans = { b: [box(1), box(2), box(3)] };
    const linesOf = (t: Typed) => pressGroups(t, [{ clientId: 'one', lines: [b] }])[0]!.lines[0]!;
    expect(linesOf(typed({}, scans))).toMatchObject({ n: 3, boxIds: ['id-1', 'id-2', 'id-3'] });
    expect(linesOf(typed({ b: '40' }, scans))).toMatchObject({ n: 40, boxIds: ['id-1', 'id-2', 'id-3'] });
    // Fewer going than were read: which ones is a guess, and a guess is not named.
    expect(linesOf(typeCount(typed({}, scans), at('b'), '1'))).toMatchObject({ n: 1, boxIds: [] });
  });

  it('a carton the books already gave away is counted and NOT named', () => {
    // Named, the server would answer «no longer here» about the very carton in his hand.
    const scans = { b: [box(1), box(2, true)] };
    expect(pressGroups(typed({}, scans), [{ clientId: 'one', lines: [b] }])[0]!.lines[0]).toMatchObject({ n: 2, boxIds: ['id-1'] });
  });
});

describe('the bar: how much goes out', () => {
  const a = line('a', 450);
  const inside = (key: string, n: number, crateId = 'C1') => line(key, n, { crateId, crateCode: 'CR-1' });

  it('nothing yet', () => {
    expect(pressTotals(NOTHING_TYPED, [a])).toEqual({ boxes: 0, loose: 0, crates: 0 });
    expect(pressTotals(typed({ a: '45' }), [])).toEqual({ boxes: 0, loose: 0, crates: 0 });
    expect(pressTotals(typed({ a: '1 000' }), [a])).toEqual({ boxes: 0, loose: 0, crates: 0 });
  });

  it('loose cartons and whole crates beside them — «10 karobka + 1 yashik»', () => {
    expect(pressTotals(typed({ a: '10', c: '12' }), [a, inside('c', 12)])).toEqual({ boxes: 22, loose: 10, crates: 1 });
  });

  it('a crate holding three goods is ONE place, and two crates are two', () => {
    const lines = [inside('c', 5), inside('d', 6), inside('e', 7), inside('f', 8, 'C2')];
    expect(pressTotals(typed({ c: '5', d: '6', e: '7', f: '8' }), lines)).toEqual({ boxes: 26, loose: 0, crates: 2 });
  });

  it('a crate opened and part-taken is not a crate handed over', () => {
    /**
     * «Berish — 2 karobka (1 yashik bilan)» tells the keeper a crate is
     * leaving while it stays on the shelf with the other ten in it (§7: «ticked
     * whole, or opened and counted»; `PressTotals`: «whole crates beside them»).
     */
    const lines = [inside('c', 12)];
    expect(pressTotals(typed({ c: '2' }), lines)).toMatchObject({ boxes: 2, crates: 0 });
    // Whole in one of its goods and not in the other is not whole.
    expect(pressTotals(typed({ c: '12' }), [...lines, inside('d', 6)])).toMatchObject({ boxes: 12, crates: 0 });
  });
});

describe('the shelf moves under a number (review of the fixes, SCR-1)', () => {
  const twenty = line('a', 20);
  const twelve = line('a', 12);
  const post = (now: Typed, row: PartyLine) => pressGroups(now, [{ clientId: 'one', lines: [row] }])[0]!.lines[0]!;

  it('eight typed over twenty is a QUESTION over twelve, and never goes out as «seen 12»', () => {
    /**
     * He typed 8, the phone slept, a colleague handed those very 8 out, the
     * list came fresh — and the same 8 left a second time: the press said «I
     * saw twelve», and twelve stood there.
     */
    const now = typeCount(NOTHING_TYPED, twenty, '8');
    expect(lineProblem(now, twenty)).toBeNull();
    expect(lineProblem(now, twelve)).toBe('moved');
    expect(post(now, twelve)).toMatchObject({ n: 8, seen: 20 });
    // The keeper looked and it stands: one tap, and it is about these twelve.
    const kept = keepCount(now, twelve);
    expect(lineProblem(kept, twelve)).toBeNull();
    expect(post(kept, twelve)).toMatchObject({ n: 8, seen: 12 });
  });

  it('the same for «Hammasi» of a crate, and for cartons only scanned', () => {
    expect(lineProblem(fillLines(NOTHING_TYPED, [line('a', 6)]), line('a', 4))).toBe('too_many');
    let read = addScan(NOTHING_TYPED, twenty, box(1)).typed;
    // …a second carton read after the shelf moved does not answer the question.
    read = addScan(read, twelve, box(2)).typed;
    expect([lineCount(read, 'a'), lineProblem(read, twelve)]).toEqual([2, 'moved']);
  });

  it('a number that GOES ON keeps the shelf it was begun over; one typed in its place does not', () => {
    const four = typeCount(NOTHING_TYPED, twenty, '1');
    expect(lineProblem(typeCount(four, twelve, '10'), twelve)).toBe('moved');
    expect(lineProblem(typeCount(four, twelve, '3'), twelve)).toBeNull();
    expect(lineProblem(typeCount(typeCount(four, twelve, ''), twelve, '1'), twelve)).toBeNull();
  });

  it('a lot that GREW is no question, and is posted as it stands — or the press could never pass', () => {
    const now = typeCount(NOTHING_TYPED, twelve, '8');
    expect(lineProblem(now, twenty)).toBeNull();
    expect(post(now, twenty)).toMatchObject({ n: 8, seen: 20 });
  });

  it('moving the rest onto another truck is about both lines as they stand', () => {
    const t1 = line('a', 45, { lotId: 'L1', truckId: 'T1' });
    const t2 = line('b', 30, { lotId: 'L1', truckId: 'T2' });
    const over = typeCount(NOTHING_TYPED, line('a', 70, { lotId: 'L1', truckId: 'T1' }), '60');
    const moved = moveRest(over, t1, restOnAnotherLine(over, t1, [t1, t2])!);
    expect([lineProblem(moved, t1), lineProblem(moved, t2)]).toEqual([null, null]);
  });

  it('cartons dropped to nothing leave no shelf behind for the next number', () => {
    const read = dropScans(addScan(NOTHING_TYPED, twenty, box(1)).typed, ['id-1']);
    expect(read.base).toEqual({});
    expect(lineProblem(addScan(read, twelve, box(2)).typed, twelve)).toBeNull();
  });
});

describe('the answer to a press', () => {
  const a = line('a', 20);
  const b = line('b', 10);

  it('takes its own numbers off and leaves what was typed since', () => {
    /** «✅ 4 karobka berildi» wiped the 7 typed for the next lot while the answer travelled (SCR-4). */
    const posted = typeCount(NOTHING_TYPED, a, '4');
    const now = typeCount(posted, b, '7');
    const after = settlePress(now, posted);
    expect(after.counts).toEqual({ b: '7' });
    expect(lineProblem(after, b)).toBeNull();
    expect(settlePress(posted, posted)).toEqual(NOTHING_TYPED);
  });

  it('a repeated press is about its FIRST sending: what was typed after it did not go', () => {
    /**
     * Five typed, written, the answer lost; three of another code typed; the
     * same button. «5 karobka berilgan» — and the three vanished from their box
     * as if they had gone too (the independent check, SCR-D).
     */
    const first = typeCount(NOTHING_TYPED, a, '5');
    const second = typeCount(first, b, '3');
    expect(settlePress(second, first).counts).toEqual({ b: '3' });
    // Its line may be gone from the shelf altogether; its number goes all the same.
    expect(settlePress(first, first).counts).toEqual({});
  });

  it('of two lost in a row, the one that comes to what was written', () => {
    const codes = [
      { clientId: 'one', lines: [a] },
      { clientId: 'two', lines: [b] },
    ];
    const first = typeCount(NOTHING_TYPED, a, '3');
    const second = typeCount(first, b, '2');
    const lost = [first, second].map((sent) => sendingOf(sent, pressGroups(sent, codes)));
    expect(sendingWritten(lost, [{ clientId: 'one', boxes: 3 }, { clientId: 'two', boxes: 2 }])).toBe(second);
    expect(sendingWritten(lost, [{ clientId: 'one', boxes: 3 }])).toBe(first);
    // Whichever was lost first: one that carried a second code did not write just this.
    expect(sendingWritten([...lost].reverse(), [{ clientId: 'one', boxes: 3 }])).toBe(first);
    // Part of it returned since, or nothing remembered: nobody guesses which.
    expect(sendingWritten(lost, [{ clientId: 'one', boxes: 1 }])).toBeNull();
    expect(sendingWritten([], [{ clientId: 'one', boxes: 3 }])).toBeNull();
  });

  it('the shelf is what is LEFT at once — his next number is not «moved» by his own hand', () => {
    const posted = typeCount(addScan(NOTHING_TYPED, b, box(1)).typed, a, '5');
    const left = shelfAfter([a, b, line('c', 4)], posted);
    expect(left.map((row) => [row.key, row.n])).toEqual([['a', 15], ['b', 9], ['c', 4]]);
    const next = typeCount(settlePress(posted, posted), left[0]!, '2');
    expect(lineProblem(next, line('a', 15))).toBeNull();
    expect(shelfAfter([a], typeCount(NOTHING_TYPED, a, '20'))).toEqual([]);
  });

  it('a carton read meanwhile on a line of the press begins the next number', () => {
    const posted = addScan(NOTHING_TYPED, a, box(1)).typed;
    const now = addScan(posted, a, box(2)).typed;
    const after = settlePress(now, posted);
    expect([lineCount(after, 'a'), after.scans.a]).toEqual([1, [box(2)]]);
    // Its own press left nineteen of the twenty: that is no colleague’s doing.
    expect(lineProblem(after, line('a', 19))).toBeNull();
    expect(lineProblem(after, line('a', 15))).toBe('moved');
  });
});

describe('a press that got no answer', () => {
  const lost = { id: 'p1', party: ['c1', 'c2'] };

  it('is found by any code of the person, whichever of them the press emptied', () => {
    /**
     * Filed under the smallest code STANDING it was lost when that code was the
     * one emptied, and 45 cartons went on paper twice (review KEEP-9).
     */
    const kept = readPending(JSON.stringify(keepPending([], lost)));
    expect(pendingOf(kept, ['c2'])).toEqual(lost);
    expect(pendingOf(kept, ['c1', 'c9'])).toEqual(lost);
    expect(pendingOf(kept, ['c3'])).toBeNull();
    expect(pendingOf([], ['c1'])).toBeNull();
  });

  it('two people’s stand side by side, and an answered one goes alone', () => {
    const other = { id: 'p2', party: ['c7'] };
    const both = keepPending(keepPending([], lost), other);
    expect([pendingOf(both, ['c1'])?.id, pendingOf(both, ['c7'])?.id]).toEqual(['p1', 'p2']);
    expect(dropPending(both, 'p1')).toEqual([other]);
    // Kept again with more codes it replaces itself, never doubles.
    expect(keepPending(both, { id: 'p1', party: ['c1', 'c2', 'c3'] }).filter((row) => row.id === 'p1')).toEqual([{ id: 'p1', party: ['c1', 'c2', 'c3'] }]);
    let many: ReturnType<typeof readPending> = [];
    for (let n = 0; n < 50; n += 1) many = keepPending(many, { id: `q${n}`, party: [`x${n}`] });
    expect([many.length, many[0]!.id]).toEqual([20, 'q49']);
  });

  it('keeps whose it was, and that he was told «no» already', () => {
    const press = { id: 'p1', party: ['c1'], who: 'GS1 · Ali', told: true };
    expect(readPending(JSON.stringify(keepPending([], press)))).toEqual([press]);
  });

  it('a value nobody of ours wrote is nothing kept', () => {
    for (const raw of [null, '', 'x', '{}', '"p1"', '[null]', '[{"id":1,"party":[]}]', '[{"id":"a"}]', '[{"id":"a","party":[1]}]']) {
      expect([raw, readPending(raw)]).toEqual([raw, []]);
    }
  });
});

describe('sixty counted from a pile two trucks brought', () => {
  // 45 of the lot came on one truck, 30 on another; the pile looks like one.
  const t1 = line('a', 45, { lotId: 'L1', truckId: 'T1' });
  const t2 = line('b', 30, { lotId: 'L1', truckId: 'T2' });
  const lines = [t1, t2];

  it('offers the rest off the other truck, and moves exactly that', () => {
    const now = typed({ a: '60' });
    const rest = restOnAnotherLine(now, t1, lines);
    expect(rest).toEqual({ line: t2, n: 15 });
    const moved = moveRest(now, t1, rest!);
    expect([lineCount(moved, 'a'), lineCount(moved, 'b')]).toEqual([45, 15]);
    expect([lineProblem(moved, t1), lineProblem(moved, t2)]).toEqual([null, null]);
  });

  it('adds to what the other truck’s line already holds', () => {
    const now = typed({ a: '50', b: '20' });
    const rest = restOnAnotherLine(now, t1, lines);
    expect(rest).toEqual({ line: t2, n: 5 });
    expect(moveRest(now, t1, rest!).counts).toEqual({ a: '45', b: '25' });
    // …and offers nothing the other line has no room for: 45 + 30 is all there is.
    expect(restOnAnotherLine(typed({ a: '76' }), t1, lines)).toBeNull();
    expect(restOnAnotherLine(typed({ a: '56', b: '20' }), t1, lines)).toBeNull();
    expect(restOnAnotherLine(typed({ a: '75' }), t1, lines)).toEqual({ line: t2, n: 30 });
  });

  it('is asked only about a number that is too big', () => {
    for (const text of ['', '0', '45', '4 5']) expect(restOnAnotherLine(typed({ a: text }), t1, lines)).toBeNull();
    expect(restOnAnotherLine(typed({ a: '60' }), t1, [t1])).toBeNull();
    expect(restOnAnotherLine(typed({ a: '60' }), t1, [])).toBeNull();
  });

  it('never from another lot, and never out of a crate or into one', () => {
    const other = line('c', 30, { lotId: 'L2', truckId: 'T2' });
    const crated = line('d', 30, { lotId: 'L1', truckId: 'T2', crateId: 'C1' });
    expect(restOnAnotherLine(typed({ a: '60' }), t1, [t1, other, crated])).toBeNull();
    expect(restOnAnotherLine(typed({ d: '40' }), crated, [crated, t1])).toBeNull();
  });

  it('does not keep more names on the line than the number it was cut to', () => {
    // Cartons the books already gave out raise a line past its shelf.
    const small = line('a', 2, { lotId: 'L1', truckId: 'T1' });
    const now = typed({}, { a: [box(1), box(2), box(3, true)] });
    const rest = restOnAnotherLine(now, small, [small, t2]);
    expect(rest).toEqual({ line: t2, n: 1 });
    const moved = moveRest(now, small, rest!);
    expect([lineCount(moved, 'a'), lineCount(moved, 'b')]).toEqual([2, 1]);
  });
});

describe('the search over the list already on the phone', () => {
  function party(name: string, codes: string[], phones: string[] = [], names: string[] = []): IssueParty {
    return {
      key: codes[0]!,
      sure: true,
      name,
      phones,
      boxes: 1,
      codes: codes.map((code, at) => ({ clientId: code, code, name: names[at] ?? name, boxes: 1, lines: [] })),
    };
  }
  const bobur = party('Bobur Karimov', ['GS777'], ['+998 90 175-78-00']);
  const yolchi = party('Yolchi', ['GS555', 'GS5564'], ['97 700 11 22'], ['Yolchi', 'Do‘kon Chorsu']);
  const all = [bobur, yolchi, party('Ali', ['AB7771']), party('Vali', ['GS77'])];
  const found = (query: string, list = all) => searchParties(list, query).map((p) => p.codes[0]!.code);

  it('an empty search is everybody, in the order they stood', () => {
    expect(found('')).toEqual(['GS777', 'GS555', 'AB7771', 'GS77']);
    expect(found('   ')).toEqual(['GS777', 'GS555', 'AB7771', 'GS77']);
    expect(searchParties([], '')).toEqual([]);
    expect(searchParties([], 'GS777')).toEqual([]);
  });

  it('the exact code leads, then the codes that begin with it', () => {
    expect(found('gs77')).toEqual(['GS77', 'GS777']);
    expect(found('777')).toEqual(['GS777', 'AB7771']);
    expect(found('GS-777')).toEqual(['GS777']);
    expect(found(' g s 7 7 7 ')).toEqual(['GS777']);
  });

  it('a second code of the person finds the person', () => {
    expect(found('GS5564')).toEqual(['GS555']);
    expect(found('chorsu')).toEqual(['GS555']);
  });

  it('a name, whatever its case and spacing', () => {
    expect(found('BOBUR')).toEqual(['GS777']);
    expect(found('bobur   kar')).toEqual(['GS777']);
    expect(found('zzz')).toEqual([]);
    expect(found('---')).toEqual([]);
  });

  it('a phone, read aloud in pieces or dialled whole', () => {
    // Stored with a country code, asked without — and the other way round.
    for (const query of ['901757800', '90 175 78 00', '+998 90 175 78 00', '(90) 175-78-00', '998901757800', '7800', '175 78']) {
      expect([query, found(query)]).toEqual([query, ['GS777']]);
    }
    for (const query of ['+998 97 700 11 22', '977001122', '97 700']) {
      expect([query, found(query)]).toEqual([query, ['GS555']]);
    }
  });

  it('three digits are a code’s, not a phone’s: half the book has «800» in a number', () => {
    expect(found('800')).toEqual([]);
  });

  it('a Cyrillic keyboard types the same code', () => {
    // «АВ» here are Cyrillic letters.
    expect(found('АВ7771')).toEqual(['AB7771']);
  });

  it('markings: unclaimed cargo is found by what is written on the carton, any script', () => {
    const rows = [{ marking: 'GS500MANIKEN' }, { marking: '马老板 № 7' }, { marking: 'Анвар' }];
    expect(searchMarkings(rows, '')).toEqual(rows);
    expect(searchMarkings(rows, 'maniken')).toEqual([rows[0]]);
    expect(searchMarkings(rows, '老板')).toEqual([rows[1]]);
    expect(searchMarkings(rows, 'анв')).toEqual([rows[2]]);
    expect(searchMarkings(rows, 'yoq')).toEqual([]);
    expect(searchMarkings([], 'x')).toEqual([]);
  });

  it('owners on a truck nobody accepted answer a question, and an empty box asks none', () => {
    const owners = [
      { code: 'GS777', name: 'Bobur', phones: ['901757800'], n: 150 },
      { code: 'GS7', name: 'Yolchi', phones: [], n: 2 },
    ];
    // Unasked they would all be «your cargo is still aboard» above the list.
    expect(searchOwners(owners, '')).toEqual([]);
    expect(searchOwners(owners, '  ')).toEqual([]);
    expect(searchOwners(owners, 'gs7').map((o) => o.code)).toEqual(['GS7', 'GS777']);
    expect(searchOwners(owners, '175 78 00').map((o) => o.n)).toEqual([150]);
    expect(searchOwners(owners, 'yolchi').map((o) => o.code)).toEqual(['GS7']);
  });

  it('a truck by its plate, typed however it was read aloud — and by its code', () => {
    const trucks = [
      { code: 'KA-041', plate: '01A123BC' },
      { code: 'KA-044', plate: '60 B 777 AA' },
      { code: 'YW-013', plate: null },
      { code: 'KA-047', plate: '新A·12345' },
    ];
    const codes = (query: string) => searchTrucks(trucks, query).map((t) => t.code);
    expect(codes('60 B 777')).toEqual(['KA-044']);
    expect(codes('60b777aa')).toEqual(['KA-044']);
    // A Russian keyboard's «В», «А», «С» are the plate's own letters.
    expect(codes('60 в 777')).toEqual(['KA-044']);
    expect(codes('01а123вс')).toEqual(['KA-041']);
    expect(codes('新a 123')).toEqual(['KA-047']);
    expect(codes('yw 13')).toEqual([]);
    expect(codes('yw-013')).toEqual(['YW-013']);
    expect(codes('ka04')).toEqual(['KA-041', 'KA-044', 'KA-047']);
  });

  it('one letter names no truck, nor does an empty box', () => {
    const trucks = [{ code: 'KA-041', plate: null }];
    for (const query of ['', ' ', 'k', '-', '4']) expect([query, searchTrucks(trucks, query)]).toEqual([query, []]);
    expect(searchTrucks([], 'ka-041')).toEqual([]);
  });
});
