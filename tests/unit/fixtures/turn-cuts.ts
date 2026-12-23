/**
 * Where a test cuts one reply into the messages of a TURN (stage 1b P1: a reply sent as up to three Telegram
 * messages) — shared by every test that reads a reply as a turn (agent-turn-splits-safety.test.ts over the 303
 * dangerous first replies, agent-turn-splits-reader.test.ts over the readers of our reply, and
 * agent-policy-first-reply.test.ts over the ordinary first replies that keep their ✅), so all three cut a reply the
 * same way.
 *
 * Every cut is an index into the reply's text; the messages are the text's slices between cuts, so they join back
 * into the reply with nothing added or lost — what the test changes is only where one message ends.
 */

/** Where a model could end a message: after a run of white space, or after a Chinese clause mark. */
export function wordCuts(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\s+/gu)) {
    const at = m.index! + m[0].length;
    if (m.index! > 0 && at < text.length) out.push(at);
  }
  for (const m of text.matchAll(/[。！？，、；：]/gu)) {
    const at = m.index! + m[0].length;
    if (at < text.length) out.push(at);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

const HAN = /\p{Script=Han}/u;
const SPACE = /\s/u;

/**
 * Where a model could end a message inside Chinese words: between two characters, one of them Chinese, neither white
 * space. Chinese puts no space between its words, so `wordCuts` alone never cuts a Chinese sentence anywhere but at
 * its clause marks.
 */
export function hanCuts(text: string): number[] {
  const out: number[] = [];
  const chars = [...text];
  let at = 0;
  for (let k = 0; k < chars.length - 1; k++) {
    const [a, b] = [chars[k]!, chars[k + 1]!];
    at += a.length;
    if ((HAN.test(a) || HAN.test(b)) && !SPACE.test(a) && !SPACE.test(b)) out.push(at);
  }
  return out;
}

/** Every cut of the two kinds above, each once, in order. */
export function anyCuts(text: string): number[] {
  return [...new Set([...wordCuts(text), ...hanCuts(text)])].sort((a, b) => a - b);
}

/** Where a sentence ends: a stop (and its closing quote or bracket) before white space, or a line break. */
export function sentenceCuts(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/[.!?…。！？؟]["'»”’)\]]*\s+|\n+/gu)) {
    const at = m.index! + m[0].length;
    if (at > 0 && at < text.length) out.push(at);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** Pairs of cuts for a three-message turn: all of them, or this many spread evenly over them, in order. */
export function cutPairs(cuts: readonly number[], most: number): [number, number][] {
  const all: [number, number][] = [];
  for (let i = 0; i < cuts.length; i++) for (let j = i + 1; j < cuts.length; j++) all.push([cuts[i]!, cuts[j]!]);
  if (all.length <= most) return all;
  const step = all.length / most;
  return Array.from({ length: most }, (_, k) => all[Math.floor(k * step)]!);
}

/** The reply as two messages, cut at `at`. */
export const twoAt = (text: string, at: number): string[] => [text.slice(0, at), text.slice(at)];

/** The reply as three messages, cut at the pair's two indexes. */
export const threeAt = (text: string, [a, b]: [number, number]): string[] => [text.slice(0, a), text.slice(a, b), text.slice(b)];
