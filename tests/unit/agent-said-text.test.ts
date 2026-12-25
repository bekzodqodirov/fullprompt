import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aviaCargoOf, papersGoTo } from '@/modules/wms/agent/run';
import { sheetLine } from '@/modules/wms/agent/read-sheet';
import { saidText, typedText } from '@/modules/wms/agent/said';

/**
 * A «ha» under «450 kg» said four hundred and fifty kilos (stage 2a). A reader of FACTS that reads the bare body sees
 * two letters and asks the customer again for what he has just confirmed — or prices without it. So every read of a
 * message's `.body` under `agent/` is counted here, and a new one is red until somebody has said which kind it is:
 * a fact (`saidText`), the customer's language or tone (the body), or a record / our own line.
 */
const DIR = 'src/modules/wms/agent';
const code = (file: string) => readFileSync(`${DIR}/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
/** A file that walks the customer's lines. */
const walks = (src: string) => /ctx\.(?:messages|burst)\b|direction === 'in'/.test(src);
const reads = (src: string) => (src.match(/\.body\b/g) ?? []).length;

/** file → how many bare reads, and why none of them is a fact a «ha» could have confirmed. */
const BARE: Record<string, [number, string]> = {
  'big-cargo.ts': [1, '«full truck» in his own words — the cubes themselves come from the measures'],
  'calc-destination.ts': [2, 'the city he TYPED; a paper’s destination is `papersGoTo`'],
  'case-by-hand.ts': [1, '«ok, rahmat» or a real message — tone'],
  'code-alone.ts': [3, 'the plain «Ha» he TYPED under the code’s own question, and that line quoted on the card'],
  'complaint-case.ts': [5, 'does he complain — tone; a paper’s confirmed figures complain of nothing (stage 3a P5)'],
  // 12, not 11 (the merge of 3a and 2a): our own line is read twice — the card number in it is hidden from the model.
  'context.ts': [12, 'the window’s size, the language of the chat, stored rows and our own sends'],
  'decide.ts': [5, 'the reply being pressed, never his line'],
  'drafts.ts': [4, 'the reply being stored'],
  'policy-input.ts': [4, 'our own sends and the reply'],
  'prompt.ts': [3, 'the chat as the model reads it: the confirmed line is printed beside the body'],
  // 30: stage 3b reads the reply's own parts twice, for the manifest of its ready texts, and our own road question once.
  'run.ts': [34, 'language, tone, the road he chose in words, «botmisiz?», «yozmang» (stage 8 P1), our own lines — and, for a colleague’s customer, what we already told him (3a P4)'],
  'tools.ts': [3, '«yana yuk bor», and a figure he labelled brutto himself'],
  'waiting-reply.ts': [2, 'does the line ask anew — tone'],
};

describe('who reads what the customer said', () => {
  it('every bare read of a body is on the list', () => {
    const now = Object.fromEntries(readdirSync(DIR).filter((f) => f.endsWith('.ts')).map((f) => [f, code(f)] as const).filter(([, c]) => walks(c) && reads(c) > 0).map(([f, c]) => [f, reads(c)]));
    expect(now).toEqual(Object.fromEntries(Object.entries(BARE).map(([f, [n]]) => [f, n])));
  });
  it('the readers of facts ask saidText', () => {
    for (const f of ['context.ts', 'policy-input.ts', 'tools.ts', 'run.ts', 'shadow.ts']) expect(readFileSync(`${DIR}/${f}`, 'utf8'), f).toContain('saidText(');
  });
});

const line = sheetLine({ attachmentIds: ['a'], rows: [], more: 0, cartons: 9, kg: 35, nettoKg: null, m3: null, from: 'Guangzhou' });
const at = new Date('2026-12-22T10:00:00Z');
const msg = (over: object) => ({ ref: 'm1', direction: 'in', body: 'ha', sentAt: at, ...over }) as never;

describe('what a «ha» carries', () => {
  it('the words typed, and the figures under them', () => {
    expect(saidText({ body: 'ha', confirmed: line })).toBe(`ha\n${line}`);
    expect(saidText({ body: '', confirmed: line })).toBe(line);
    expect(saidText({ body: 'ha', confirmed: null })).toBe('ha');
    expect(typedText({ body: 'ha', confirmed: line })).toBe('ha');
  });

  it('a flight’s kilos and the place it starts are the confirmed paper’s', () => {
    const measures = [{ ref: 'w1', kind: 'weight', value: 35, messageRef: 'm1' }] as never;
    const cargo = (confirmed: string | null) => aviaCargoOf({ outcomes: [] }, { messages: [msg({ confirmed })], measures, lastQuote: null });
    expect(cargo(line).kg).toBe(35);
    expect(cargo(line).origin).toMatch(/guang/i);
    expect(cargo(null)).toEqual({ kg: null, origin: null });
  });

  it('a paper that names where the goods go is heard before any «ha» — not after a «yo‘q», and not on our own file', () => {
    const r = (over: object) => ({ direction: 'in', state: 'unconfirmed', result: { toPlace: 'Almaty' }, ...over }) as never;
    expect(papersGoTo({ readings: [r({})] })).toEqual(['Almaty']);
    expect(papersGoTo({ readings: [r({ state: 'corrected' }), r({ direction: 'out' }), r({ result: null })] })).toEqual([]);
    expect(papersGoTo({ readings: null as never })).toEqual([]);
  });
});
