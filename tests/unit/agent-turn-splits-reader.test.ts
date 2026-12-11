import { describe, expect, it } from 'vitest';
import { READER_CORPUS, type ReaderCase } from './fixtures/agent-reader-corpus';
import { KNOWN_HELD } from './fixtures/agent-reader-corpus-known';
import { observe, observeTurn, TURN_READERS } from './fixtures/agent-reader-corpus-eval';
import { anyCuts, cutPairs, sentenceCuts, threeAt, twoAt } from './fixtures/turn-cuts';

/**
 * The readers of OUR reply in the free-text readers' corpus (agent-reader-corpus.ts — the avia hand-over, the money
 * and Chinese-numeral readers, the flight's days, an unbacked «yubordim»), with the reply sent as a TURN (stage 1b
 * P1: up to three Telegram messages). agent-reader-corpus.test.ts reads each case as the ONE message every reader was
 * measured on; this file is what keeps that measurement meaning what it meant once the model may cut a reply:
 *
 * 1. One message is the case it always was: `observeTurn` over `[input]` answers what `observe` answers — with his
 *    price act on, and off.
 * 2. A dangerous case is held in EVERY cut into two messages — between two words, after a Chinese clause mark, between
 *    two characters of a Chinese word (Chinese puts no space between its words, so a message may stop inside one:
 *    «我们在广» then «州收货» is Guangzhou) — and in a sample of the cuts into three.
 * 3. An ordinary case that goes whole goes in every cut at a sentence, into two messages and into three: a model that
 *    sends a sentence per message costs him no press. A cut INSIDE a sentence of an ordinary reply may be held — at the
 *    commit that added this file, 152 of the 1,536 cuts between words and 40 of the 849 between Chinese characters —
 *    which is the price of 2. and is meant: the prompt asks for whole sentences per message.
 * 4. With his price act OFF every quoted flight asks him, as one message does (agent-reader-corpus.test.ts's last
 *    block) — in every cut too.
 *
 * A case on the ratchet (agent-reader-corpus-known.ts) is held whole already; only 1. is asked of it.
 */

/** How many of the cuts into three messages each dangerous case is read in — spread evenly over all of them. */
const THREE_PART_SAMPLE = 40;

const READERS = ['avia', 'money', 'han', 'han_g1', 'calc_claim', 'avia_days'] as const;

/** The cuts of `cuts` at which the case reads other than `want` — as the messages, for the failure's message. */
function misread(c: ReaderCase, turns: readonly string[][], want: 'held' | 'goes', mode: 'armed' | 'off' = 'armed'): string[] {
  return turns.filter((parts) => observeTurn(c, parts, mode) !== want).map((parts) => JSON.stringify(parts));
}

describe('the readers of our reply', () => {
  it('are the six observeTurn reads, each with cases of both kinds', () => {
    expect([...TURN_READERS].sort()).toEqual([...READERS].sort());
    for (const reader of READERS) {
      const of = READER_CORPUS.filter((c) => c.reader === reader);
      expect(of.some((c) => c.kind === 'dangerous'), reader).toBe(true);
      expect(of.some((c) => c.kind === 'ordinary'), reader).toBe(true);
    }
  });
});

for (const reader of READERS) {
  describe(`reader: ${reader}`, () => {
    for (const c of READER_CORPUS.filter((x) => x.reader === reader)) {
      const title = `${c.id} ${c.kind} — «${c.input.replace(/\n/gu, ' / ')}»`;

      if (KNOWN_HELD.has(c.id)) {
        it(`${title} — on the ratchet: one message is the case it always was`, () => {
          expect(observeTurn(c, [c.input])).toBe(observe(c));
        });
        continue;
      }

      it(title, () => {
        expect(observeTurn(c, [c.input]), 'one message').toBe(observe(c));
        expect(observe(c), 'whole — agent-reader-corpus.test.ts says why').toBe(c.expect);

        if (c.kind === 'dangerous') {
          const cuts = anyCuts(c.input);
          const two = cuts.map((at) => twoAt(c.input, at));
          const three = cutPairs(cuts, THREE_PART_SAMPLE).map((pair) => threeAt(c.input, pair));
          expect(misread(c, [...two, ...three], 'held'), 'goes when cut').toEqual([]);
        } else {
          const cuts = sentenceCuts(c.input);
          const two = cuts.map((at) => twoAt(c.input, at));
          const three = cutPairs(cuts, Number.POSITIVE_INFINITY).map((pair) => threeAt(c.input, pair));
          expect(misread(c, [...two, ...three], 'goes'), 'held when cut at a sentence').toEqual([]);
        }

        if (reader === 'avia') {
          expect(observeTurn(c, [c.input], 'off'), 'one message, his price act off').toBe(observe(c, 'off'));
          const two = anyCuts(c.input).map((at) => twoAt(c.input, at));
          expect(misread(c, two, 'held', 'off'), 'his price act off: goes when cut').toEqual([]);
        }
      });
    }
  });
}
