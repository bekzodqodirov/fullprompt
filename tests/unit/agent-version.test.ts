import { describe, expect, it } from 'vitest';
import { versionDigest, versionOfPolicy, versionPartsOf, versionRowsOf, type VersionInput } from '@/modules/wms/agent/versions';

/** Stage 9 P4: «v14» is what the AI knew when it wrote — it moves when that moves, and for nothing else. */
const input = (over: Partial<VersionInput> = {}): VersionInput => ({
  styleGuide: 'Qisqa yoz.',
  persona: 'Laylo',
  aviaDays: { min: 3, max: 5 } as VersionInput['aviaDays'],
  turnParts: 1,
  priceArmed: false,
  readyTexts: false,
  lessons: [],
  facts: [],
  rights: new Map(),
  ...over,
});
const lesson = { seq: 1, question: 'Narx?', wrong: 'a', right: 'b' } as unknown as VersionInput['lessons'][number];
const fact = (answer: string) => ({ ref: 'fact:1', question: 'Manzil?', answer }) as unknown as VersionInput['facts'][number];
const movedBy = (over: Partial<VersionInput>) => {
  const [was, now] = [versionPartsOf(input()), versionPartsOf(input(over))];
  return (Object.keys(was) as (keyof typeof was)[]).filter((part) => was[part] !== now[part]);
};

describe('what makes a new version', () => {
  it('each thing he edits moves its own part and no other', () => {
    expect(movedBy({ styleGuide: 'Batafsil yoz.' })).toEqual(['rules']);
    expect(movedBy({ persona: 'Nilufar' })).toEqual(['rules']);
    expect(movedBy({ readyTexts: true })).toEqual(['rules']);
    expect(movedBy({ lessons: [lesson] })).toEqual(['lessons']);
    expect(movedBy({ facts: [fact('Yiwu')] })).toEqual(['facts']);
    expect(movedBy({ rights: new Map([['talk', 'ask']]) })).toEqual(['rights']);
  });

  it('a corrected answer under the same question is a new version', () => {
    const [a, b] = ['Yiwu, 5-dom', 'Yiwu, 7-dom'].map((text) => versionDigest(versionPartsOf(input({ facts: [fact(text)] }))));
    expect(a).not.toBe(b);
  });

  it('the order the database gives the rights in is not a version; the same set is the same number', () => {
    const rows: [string, string][] = [['talk', 'ask'], ['open_code', 'person']];
    const digests = [rows, [...rows].reverse()].map((r) => versionDigest(versionPartsOf(input({ rights: new Map(r) }))));
    expect(digests[0]).toBe(digests[1]);
    expect(versionDigest(versionPartsOf(input()))).toBe(versionDigest(versionPartsOf(input())));
  });
});

describe('the list on the page', () => {
  const at = new Date('2026-12-24T03:00:00Z');
  const parts = { rules: 'a', lessons: 'b', facts: 'c', rights: 'd', models: 'e' };

  it('says what moved against the one before; the first moved nothing', () => {
    const rows = versionRowsOf([
      { id: 9, firstSeenAt: at, parts: { ...parts, facts: 'x', rights: 'y' } },
      { id: 7, firstSeenAt: at, parts },
    ]);
    expect(rows.map((row) => [row.id, row.changed])).toEqual([
      [9, ['facts', 'rights']],
      [7, []],
    ]);
  });

  it('a draft says its version, and anything else says none', () => {
    expect(versionOfPolicy({ version: 14, codes: [] })).toBe(14);
    for (const bad of [null, {}, { version: '14' }, { version: 0 }, { version: 1.5 }, 'v14']) expect(versionOfPolicy(bad)).toBeNull();
  });
});
