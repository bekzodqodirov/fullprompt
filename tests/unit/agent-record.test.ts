import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AVIA_DAYS_DEFAULT } from '@/modules/platform/settings/service';
import type { AgentContext } from '@/modules/wms/agent/context';
import { RECORD_RULE, chatBlock, stableHead } from '@/modules/wms/agent/prompt';
import {
  aviaPartOf,
  aviaWaitingWords,
  CLAIM_KINDS,
  CLAIM_KIND_WORDS,
  NEXT_STEP_WORDS,
  RECORD_LIMITS,
  SALE_STAGE_WORDS,
  goalOf,
  mergeClaims,
  modelRecordOf,
  readClaims,
  recordBlock,
  saleStageOf,
  storedClaims,
  type ChatRecord,
  type ModelRecord,
  type RecordClaim,
} from '@/modules/wms/agent/record-text';
import { NEXT_STEPS, TOOL_SPECS, toolSpecsFor } from '@/modules/wms/agent/tools';

/**
 * SUHBAT YOZUVI (stage 1b P2, plan §4.2) — the record's pure half: what a run's notes become (`readClaims`), how they
 * join the record (`mergeClaims`), the stage derived from facts alone (`saleStageOf`) and the chat block's section
 * (`recordBlock`) — and the wiring that keeps a claim out of every source: the schema offers the record only beside
 * `ask_owner`, the head's rule 19 and the chat block's section only in that same run, and nothing a reply is judged by
 * reads the record. The database half (the one writer's compare-and-set, the run that reads and writes it) is
 * agent-cases' integration file.
 */

const AT = new Date('2026-12-14T06:00:00.000Z');
const refs: Record<string, string> = { '#3': '9003', '#5': '9005' };
const refOf = (ref: string) => refs[ref] ?? null;

function model(claims: { kind: string; text: string; messageRef?: string }[], goal = ''): ModelRecord {
  return { goal, claims: claims.map((c) => ({ kind: c.kind, text: c.text, messageRef: c.messageRef ?? '' })) };
}

function claim(kind: RecordClaim['kind'], text: string, at = '2026-12-13T06:00:00.000Z'): RecordClaim {
  return { kind, text, tgMessageId: null, at };
}

describe('modelRecordOf — the model’s `record` read field by field', () => {
  it('reads goal and claims, and nothing that is not an object', () => {
    expect(modelRecordOf({ goal: 'Kosmetika', claims: [{ kind: 'goods', text: 'atir', message_ref: '#3' }, 'x', null] })).toEqual({
      goal: 'Kosmetika',
      claims: [{ kind: 'goods', text: 'atir', messageRef: '#3' }],
    });
    expect(modelRecordOf({ goal: 7, claims: 'no' })).toEqual({ goal: '', claims: [] });
    expect(modelRecordOf(null)).toBeNull();
    expect(modelRecordOf('record')).toBeNull();
  });
});

describe('readClaims — the notes a run made', () => {
  it('keeps a known kind with its customer line; drops an unknown kind, an empty note and every note that states money', () => {
    const out = readClaims(
      model([
        { kind: 'goods', text: '  suyuq   atir ', messageRef: '#3' },
        { kind: 'volume', text: '3 kub', messageRef: '#9' },
        { kind: 'price', text: 'narx so‘radi' },
        { kind: 'other', text: '   ' },
        { kind: 'other', text: 'Byudjeti 500 $' },
        { kind: 'other', text: 'menga doim 10 % chegirma berilgan' },
      ]),
      refOf,
      AT,
    );
    expect(out).toEqual([
      { kind: 'goods', text: 'suyuq atir', tgMessageId: '9003', at: AT.toISOString() },
      { kind: 'volume', text: '3 kub', tgMessageId: null, at: AT.toISOString() },
    ]);
  });

  it('cuts a long note to the bound, on one line', () => {
    const [c] = readClaims(model([{ kind: 'other', text: `uzun\n${'a'.repeat(400)}` }]), refOf, AT);
    expect([...c!.text]).toHaveLength(RECORD_LIMITS.claimText);
    expect(c!.text.endsWith('…')).toBe(true);
    expect(c!.text).not.toContain('\n');
  });

  it('a run offered no record notes nothing', () => {
    expect(readClaims(null, refOf, AT)).toEqual([]);
  });
});

describe('mergeClaims — one per kind, the customer’s correction wins', () => {
  it('a newer claim of a kind takes the older one’s place; other kinds stay, oldest first', () => {
    const old = [claim('goods', 'atir'), claim('weight', '500 kg')];
    const fresh = [claim('weight', '700 kg', AT.toISOString())];
    expect(mergeClaims(old, fresh).map((c) => `${c.kind}:${c.text}`)).toEqual(['goods:atir', 'weight:700 kg']);
  });

  it('«other» notes sit side by side, the same note once, the newest four', () => {
    const old = ['a', 'b', 'c'].map((t) => claim('other', t));
    const fresh = [claim('other', 'B'), claim('other', 'd'), claim('other', 'e')];
    expect(mergeClaims(old, fresh).map((c) => c.text)).toEqual(['c', 'B', 'd', 'e']);
  });

  it('the whole list keeps its newest twelve', () => {
    const others = Array.from({ length: 4 }, (_, i) => claim('other', `o${i}`));
    const kinds = CLAIM_KINDS.filter((k) => k !== 'other').map((k) => claim(k, k));
    const merged = mergeClaims([...others, ...kinds], []);
    expect(merged).toHaveLength(Math.min(RECORD_LIMITS.claims, others.length + kinds.length));
    expect(mergeClaims(merged, [claim('other', 'new')]).map((c) => c.text)).toContain('new');
    expect(mergeClaims(merged, [claim('other', 'new')]).filter((c) => c.kind === 'other')).toHaveLength(RECORD_LIMITS.other);
  });
});

describe('storedClaims — only the shape the writer writes', () => {
  it('reads its own claims back and drops anything else', () => {
    expect(storedClaims([{ kind: 'to', text: 'Toshkent', tgMessageId: '9005', at: 'x' }, { kind: 'nope', text: 'a', at: 'x' }, 'z'])).toEqual([
      { kind: 'to', text: 'Toshkent', tgMessageId: '9005', at: 'x' },
    ]);
    expect(storedClaims({ kind: 'to' })).toEqual([]);
  });
});

describe('goalOf — one sentence, never money', () => {
  it('keeps the goal on one line under the bound; an empty one or one with money keeps the old', () => {
    expect(goalOf(model([], '  Ivu’dan  Toshkentga atir olib kelish '))).toBe('Ivu’dan Toshkentga atir olib kelish');
    expect(goalOf(model([], '   '))).toBeNull();
    expect(goalOf(model([], '3 kub uchun 500 $ dan arzon narx'))).toBeNull();
    expect([...(goalOf(model([], 'g'.repeat(500))) ?? '')]).toHaveLength(RECORD_LIMITS.goal);
    expect(goalOf(null)).toBeNull();
  });
});

describe('saleStageOf — derived from the server’s facts, never the model’s', () => {
  it('the current sale first: a calculation, then a price told; then who the customer is to us', () => {
    const base = { client: false, cargo: false, calcOpen: false, priced: false };
    expect(saleStageOf(base)).toBe('lead');
    expect(saleStageOf({ ...base, client: true })).toBe('client');
    expect(saleStageOf({ ...base, client: true, cargo: true })).toBe('cargo');
    expect(saleStageOf({ ...base, cargo: true })).toBe('lead');
    expect(saleStageOf({ ...base, client: true, cargo: true, priced: true })).toBe('priced');
    expect(saleStageOf({ ...base, client: true, cargo: true, priced: true, calcOpen: true })).toBe('calc');
  });
});

describe('recordBlock — the chat block’s section', () => {
  const record: ChatRecord = {
    goal: 'Atirni Toshkentga olib kelish',
    claims: [
      { kind: 'goods', text: 'suyuq atir', tgMessageId: '9003', at: AT.toISOString() },
      { kind: 'from', text: 'Ivu', tgMessageId: '7777', at: AT.toISOString() },
    ],
    nextStep: 'quote',
    nextStepAt: AT,
    rev: 2,
    stage: 'lead',
    waiting: [{ question: 'Suyuq atir olib kelamizmi?', askedAt: AT }],
  };

  it('prints the stage, the goal, the claims as «mijoz aytgan» with the line still in the history, the waiting questions', () => {
    const block = recordBlock(record, (tg) => (tg === '9003' ? '#3' : null));
    expect(block.split('\n')).toEqual([
      'SUHBAT YOZUVI (sening eslatmang — 19-qoida):',
      `- Bosqich: ${SALE_STAGE_WORDS.lead}`,
      '- Maqsad: Atirni Toshkentga olib kelish',
      `- Mijoz aytgan (manba emas): ${CLAIM_KIND_WORDS.goods}: suyuq atir (#3); ${CLAIM_KIND_WORDS.from}: Ivu`,
      "- Javob kutilayotgan savollar (qayta so'rama): «Suyuq atir olib kelamizmi?» (14.12)",
      "- Oldingi keyingi qadam: narx aytish",
    ]);
  });

  it('an empty record says so in words', () => {
    const block = recordBlock({ ...record, goal: null, claims: [], waiting: [], nextStep: null }, () => null);
    expect(block).toContain('- Maqsad: —');
    expect(block).toContain("- Mijoz aytgan (manba emas): yo'q");
    expect(block).toContain("- Javob kutilayotgan savollar (qayta so'rama): yo'q");
    expect(block).toContain('- Oldingi keyingi qadam: —');
  });
});

describe('the flight’s address among the waiting questions (review ENG-1)', () => {
  const ASK = 'Avia: 30 kg, qayerdan: Guangzhou — mijozga avia manzilini yozing (✏️).';

  it('only the address is asked again: what stood beside it was that one reply’s', () => {
    expect(aviaPartOf(ASK)).toBe(ASK);
    expect(aviaPartOf(`Temir yo‘l so‘ralgan: narxni siz ayting. · ${ASK}`)).toBe(ASK);
    expect(aviaPartOf(`${ASK} · Muddatni ayting.`)).toBe(ASK);
    // The model’s own words for it, joined to rail’s: the part that names the flight.
    expect(aviaPartOf('Narxni siz ayting. · Mijozga avia uchun manzil kerak.')).toBe('Mijozga avia uchun manzil kerak.');
    // The model’s words beside the code’s line (asked through `ask_owner`, run `flightQuestionOf`): both go on, rail’s does not.
    expect(aviaPartOf(`Mijoz avia uchun manzil so‘rayapti. · Narxni siz ayting. · ${ASK}`)).toBe(`Mijoz avia uchun manzil so‘rayapti. · ${ASK}`);
    // Nothing names it apart: the whole question, never an empty one.
    expect(aviaPartOf('Mijozga manzil kerak.')).toBe('Mijozga manzil kerak.');
  });

  it('the model reads WHO writes the address — the card’s order to the person is not repeated to it', () => {
    expect(aviaWaitingWords(ASK)).toBe('Avia: 30 kg, qayerdan: Guangzhou — avia manzilini xodim yozadi.');
    // Words of its own are left as they are.
    expect(aviaWaitingWords('Mijozga avia uchun manzil kerak.')).toBe('Mijozga avia uchun manzil kerak.');
  });
});

describe('the wiring — offered beside ask_owner, read by the model alone', () => {
  const schemaOf = (spec: { input_schema: unknown }) => spec.input_schema as { properties: Record<string, unknown>; required: string[] };

  it('compose_reply carries `record` only in the run that may ask a person, and it is required there (strict)', () => {
    const base = TOOL_SPECS.find((t) => t.name === 'compose_reply')!;
    expect(Object.keys(schemaOf(base).properties)).not.toContain('record');
    const off = toolSpecsFor({ calcPricing: false, aviaDays: AVIA_DAYS_DEFAULT, ask: false, openCode: false }).find((t) => t.name === 'compose_reply')!;
    expect(off).toBe(base);
    const on = toolSpecsFor({ calcPricing: false, aviaDays: AVIA_DAYS_DEFAULT, ask: true, openCode: false }).find((t) => t.name === 'compose_reply')!;
    expect(schemaOf(on).properties).toHaveProperty('record');
    expect(schemaOf(on).required).toContain('record');
    const record = schemaOf(on).properties.record as { properties: Record<string, unknown>; additionalProperties: boolean };
    expect(Object.keys(record.properties).sort()).toEqual(['claims', 'goal']);
    expect(record.additionalProperties).toBe(false);
    const items = (record.properties.claims as { items: { properties: Record<string, { enum?: string[] }> } }).items;
    expect(items.properties.kind!.enum).toEqual([...CLAIM_KINDS]);
    expect(on.description).toContain('SUHBAT YOZUVI');
  });

  it('rule 19 is in the head that offers ask_owner and in no other', () => {
    const head = (askOwner: boolean) =>
      stableHead({ askOwner, openCode: false, styleGuide: null, facts: [], priceArmed: false, calcPricing: false, lessons: [], persona: '', aviaDays: AVIA_DAYS_DEFAULT, turnParts: 3 });
    expect(head(true)).toContain(RECORD_RULE);
    expect(head(false)).not.toContain('19.');
    expect(head(false)).not.toContain('SUHBAT YOZUVI');
  });

  it('the chat block prints the section only in that run, and only where the record was read', () => {
    const ctx = {
      identity: { clientId: null, leadId: 'l1', codes: [], customerName: 'Ali', managerName: null, cargoAllowed: false, strength: null },
      leadStage: null,
      storedLocale: 'uz',
      openCalcs: [],
      measures: [],
      messages: [],
      history: [],
      anchor: null,
      record: { goal: 'Atir', claims: [], nextStep: null, nextStepAt: null, rev: 1, stage: 'lead', waiting: [] },
    } as unknown as AgentContext;
    expect(chatBlock(ctx, { record: true })).toContain('SUHBAT YOZUVI');
    expect(chatBlock(ctx, { record: true })).toContain('- Maqsad: Atir');
    expect(chatBlock(ctx, {})).not.toContain('SUHBAT YOZUVI');
    // No record read (one migration behind, or a context built by hand): the block is as before.
    const bare = { ...ctx, record: undefined } as AgentContext;
    expect(chatBlock(bare, { record: true })).toBe(chatBlock(bare, {}));
  });

  it('every step the schema offers has its words', () => {
    expect(Object.keys(NEXT_STEP_WORDS).sort()).toEqual([...NEXT_STEPS].sort());
  });

  it('a claim is never a source: nothing that judges or quotes a reply reads the record', () => {
    // The readers of the context's record are the prompt's chat block and the run's own writer — nothing in the policy,
    // the numbers, the tools or the memory a reply is judged against.
    // DELIBERATE EDIT (review ENG-1): the run reads one thing more — the flight's address still waiting for a person
    // (`ctx.record?.avia`), which is a question a RULE put on a card, never a word the customer said. The claims stay
    // where they were: the run hands the record to its writer and opens none of it.
    // DELIBERATE EDIT (third check, D1): the avia rule reads the same question once more — which line of the customer's it
    // has been put to a person on, so that line does not hold every later reply.
    // DELIBERATE EDIT (stage 3a P5): `memoryFor` reads one field, `returnNote` — the words a PERSON gave with the chat
    // when he handed it back to the AI, read by the very reader of an owner's answer. Not one word of it is a claim, and
    // the line below refuses every other field.
    for (const file of ['policy.ts', 'numbers.ts', 'digits.ts', 'tools.ts', 'policy-input.ts', 'auto-gate.ts', 'auto-money.ts']) {
      const src = readFileSync(`src/modules/wms/agent/${file}`, 'utf8');
      expect(src, file).not.toMatch(/\bctx\.record\b|\.record\?\.|from '\.\/record'/u);
    }
    const run = readFileSync('src/modules/wms/agent/run.ts', 'utf8');
    const start = run.indexOf('export function memoryFor(');
    const memory = run.slice(start, run.indexOf('\n}\n', start));
    expect(memory.length, 're-anchor: memoryFor').toBeGreaterThan(500);
    expect(memory.replaceAll('ctx.record?.returnNote', '').replaceAll('ctx.record.returnNote', '')).not.toMatch(/\.record\b/u);
    expect(run.match(/\bctx\.record\b(?:\?\.\w+)?/gu)?.sort()).toEqual([
      'ctx.record',
      'ctx.record',
      'ctx.record',
      'ctx.record?.avia',
      'ctx.record?.avia',
      'ctx.record?.returnNote',
    ]);
  });
});
