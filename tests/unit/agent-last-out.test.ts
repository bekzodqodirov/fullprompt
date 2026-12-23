import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  burstSince,
  isAnswerOut,
  lastAnswerIndex,
  lastAnswerOut,
  lastOutAny,
  type OutLine,
} from '@/modules/wms/agent/last-out';

/**
 * «A holding line is not an answer» (stage 1b P2, `docs/ai-toliq/qurish/STAGE-1B-1C.md` §4.2, §7). The holding line
 * («…javobini shu yerga yozaman») tells the customer the answer is still COMING, so the run that finally answers must
 * find his question in its burst — a holding row never ends a burst and never answers «did our last message ask».
 * The one reader that keeps the RAW last out is the echo clause (`lastOutAny`, ⭐ §4.2).
 *
 * The fixtures carry what a reader cares about: who wrote the line, whether the ROW is a holding line, and the text —
 * the mark is the row's, never the words, so one fixture is a person's line that happens to say the holding sentence.
 */

interface Line extends OutLine {
  id: string;
  text: string;
}

const HOLDING_UZ = 'Savolingizni aniqlashtiryapman — javobini shu yerga yozaman.';

const inn = (id: string, text = id): Line => ({ id, direction: 'in', text });
const ans = (id: string, text = id): Line => ({ id, direction: 'out', text });
const hold = (id: string): Line => ({ id, direction: 'out', holding: true, text: HOLDING_UZ });

const ids = (lines: readonly Line[]) => lines.map((l) => l.id);

describe('isAnswerOut — what counts as our answer', () => {
  it('a customer line is never ours', () => {
    expect(isAnswerOut(inn('q'))).toBe(false);
    expect(isAnswerOut({ direction: 'in', holding: true })).toBe(false);
  });

  it('our line is an answer unless its ROW is a holding line', () => {
    expect(isAnswerOut(ans('a'))).toBe(true);
    expect(isAnswerOut({ direction: 'out', holding: false })).toBe(true);
    expect(isAnswerOut(hold('h'))).toBe(false);
  });

  it('ABSENT reads as an answer — a context built by hand or a database one migration behind reads as before', () => {
    const line: OutLine = { direction: 'out' };
    expect('holding' in line).toBe(false);
    expect(isAnswerOut(line)).toBe(true);
  });

  it('the mark is the row, never the words: a person who writes the holding sentence has ANSWERED', () => {
    const own = ans('p', HOLDING_UZ);
    expect(isAnswerOut(own)).toBe(true);
    expect(burstSince([inn('q1'), own, inn('q2')]).map((l) => l.id)).toEqual(['q2']);
  });
});

describe('the burst — the customer’s lines since our last ANSWER', () => {
  it('a holding line between his lines does not end the burst: his question before it and his line after it are both in', () => {
    const chat = [ans('a0'), inn('q1'), hold('h1'), inn('q2')];
    expect(ids(burstSince(chat))).toEqual(['q1', 'q2']);
  });

  it('the run that answers after a holding line ALONE still sees the question — the empty card §4.2 names', () => {
    const chat = [ans('a0'), inn('q1'), hold('h1')];
    expect(ids(burstSince(chat))).toEqual(['q1']);
    // The raw reading the readers had before P2 — «his lines since our last out» — is the empty burst.
    const rawLast = chat.map((l) => l.direction).lastIndexOf('out');
    expect(chat.slice(rawLast + 1).filter((l) => l.direction === 'in')).toEqual([]);
  });

  it('two holding lines in a row are stepped over alike', () => {
    expect(ids(burstSince([inn('q0'), ans('a1'), inn('q1'), hold('h1'), inn('q2'), hold('h2')]))).toEqual(['q1', 'q2']);
  });

  it('an answer ends the burst: his lines before our last answer are not in it', () => {
    expect(ids(burstSince([inn('q0'), hold('h0'), ans('a1'), inn('q1')]))).toEqual(['q1']);
  });

  it('when we never answered, the burst is every line of his — holding lines stepped over', () => {
    expect(ids(burstSince([inn('q0'), hold('h0'), inn('q1')]))).toEqual(['q0', 'q1']);
  });

  it('nothing after our answer is an empty burst; an empty chat is an empty burst', () => {
    expect(burstSince([inn('q0'), ans('a1')])).toEqual([]);
    expect(burstSince([])).toEqual([]);
  });

  it('never carries a line of ours — a holding line is skipped, not counted as his', () => {
    for (const line of burstSince([ans('a0'), inn('q1'), hold('h1'), inn('q2'), hold('h2')])) {
      expect(line.direction).toBe('in');
    }
  });
});

describe('«did our last message ask» reads our last ANSWER — the echo clause alone reads the raw last out', () => {
  const chat = [inn('q0'), ans('a1', 'Necha kub?'), inn('q1'), hold('h1')];

  it('lastAnswerOut steps over the holding line to the answer that asked', () => {
    expect(lastAnswerOut(chat)?.id).toBe('a1');
    expect(lastAnswerIndex(chat)).toBe(1);
  });

  it('lastOutAny is the holding line itself — what an auto-responder echoes within seconds', () => {
    expect(lastOutAny(chat)?.id).toBe('h1');
  });

  it('only holding lines of ours → no answer at all, while the raw last out is the newest of them', () => {
    const onlyHolding = [inn('q0'), hold('h0'), inn('q1'), hold('h1')];
    expect(lastAnswerOut(onlyHolding)).toBeNull();
    expect(lastAnswerIndex(onlyHolding)).toBe(-1);
    expect(lastOutAny(onlyHolding)?.id).toBe('h1');
  });

  it('no line of ours → null both ways', () => {
    expect(lastAnswerOut([inn('q0')])).toBeNull();
    expect(lastOutAny([inn('q0')])).toBeNull();
    expect(lastAnswerOut([])).toBeNull();
    expect(lastOutAny([])).toBeNull();
  });
});

describe('the readers hand back the caller’s own lines, untouched', () => {
  it('the same objects, in the same order — no copy a later reader could disagree with', () => {
    const chat = Object.freeze([ans('a0'), inn('q1'), hold('h1'), inn('q2')].map((l) => Object.freeze(l)));
    const burst = burstSince(chat);
    expect(burst[0]).toBe(chat[1]);
    expect(burst[1]).toBe(chat[3]);
    expect(lastAnswerOut(chat)).toBe(chat[0]);
    expect(lastOutAny(chat)).toBe(chat[2]);
  });
});

/**
 * Every reader of «our last answer» asks this module or its SQL twin (`holdingLineSql`) — source-shape on purpose: each
 * reader is a query or an assembly with no seam a pure test reaches, and «one reader forgot» is the defect the plan
 * names (§10, «the burst»). The behaviour is the integration file `agent-cases`'s.
 */
describe('the readers that step over a holding line, and the one that does not', () => {
  const src = (file: string) => readFileSync(join(__dirname, '..', '..', 'src/modules/wms/agent', file), 'utf8');

  it('the run’s context: our last ANSWER and the burst since it, through last-out — never «the last out» by hand', () => {
    const context = src('context.ts');
    expect(context).toMatch(/const lastOut = lastAnswerOut\(messages\);/u);
    expect(context).toMatch(/const burst = burstSince\(messages\);/u);
    expect(context).not.toMatch(/lastIndexOf\('out'\)/u);
    // The mark is the row's: the thread copy of an outbox `holding` part.
    expect(context).toMatch(/holding: sql<boolean>`\(\$\{tgMessages\.direction\} = 'out' AND \$\{holdingLineSql\(tgMessages\)\}\)`/u);
  });

  it('the echo clause alone keeps the RAW last out (⭐ §4.2)', () => {
    expect(src('run.ts')).toMatch(/lastOutAt: lastOutAny\(ctx\.messages\)\?\.sentAt \?\? null,/u);
  });

  it('the SQL readers of «his lines since our last answer» exclude holding lines', () => {
    expect(src('auto-send.ts')).toMatch(/AND NOT \$\{holdingLineSql\(sql\.raw\('o'\)\)\}\), 0\)`;/u);
    expect(src('owner-answer.ts')).toMatch(/sql`NOT \$\{holdingLineSql\(tgMessages\)\}`,/u);
    expect(src('context.ts')).toMatch(/\(\$\{partKindSql\(sql\.raw\('o'\)\)\} = 'holding'\) AS holding/u);
  });
});

describe('last-out.ts stays a leaf — the listener, the page and the run read it', () => {
  it('imports nothing', () => {
    const source = readFileSync(join(__dirname, '..', '..', 'src/modules/wms/agent/last-out.ts'), 'utf8');
    expect(source).not.toMatch(/^\s*import\b/mu);
    expect(source).not.toMatch(/\brequire\(/u);
  });
});
