import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGENT_1B_BOUNDS, SETTING_DEFAULTS } from '@/modules/platform/settings/service';
import { draftFromRun, type RunDraftInput } from '@/modules/wms/agent/drafts';
import { replyShapeRule } from '@/modules/wms/agent/prompt';
import {
  OUTBOX_PARTS_MAX,
  PART_FLOW,
  PART_JOIN,
  PART_KINDS,
  PART_SEPARATOR,
  TURN_PARTS_MAX,
  cardTextOf,
  composeTurn,
  foldProse,
  joinParts,
  messagesOf,
  partTexts,
  partsOf,
  partsOfReply,
  partsToStore,
  proseOf,
  readingsOf,
  storedParts,
  type TurnPart,
} from '@/modules/wms/agent/turn';

/**
 * What a TURN is (stage 1b P1, `docs/ai-toliq/qurish/STAGE-1B-1C.md` §4.0-§4.1; his 13 ⭐ a — at most three messages a
 * reply, counting every message of the turn). The pure half of turn.ts: the order prose → block → holding, the cap,
 * the fold that never loses a word, the joined text every pre-1b reader keeps reading, the card text a press digests,
 * the stored parts read back off the draft's jsonb, and the two READINGS every check reads a turn in. P1's `checkTurn`
 * half is agent-turn-check.test.ts; the corpora cut into messages are agent-turn-splits-*.test.ts.
 */

const MD5 = '0123456789abcdef0123456789abcdef';
const block = (body: string, factId = 'fact-1'): TurnPart => ({ kind: 'block', body, blockRef: { factId, md5: MD5 } });
const HOLD = 'Savolingizni aniqlashtiryapman — javobini shu yerga yozaman.';

describe('the closed lists and the cap', () => {
  it('a part is prose, block, holding or (stage 4) file — the column’s CHECK reserves first for stage 8', () => {
    expect([...PART_KINDS]).toEqual(['prose', 'block', 'holding', 'file']);
  });

  it('the cap is his three — the setting’s ceiling and its default — and the outbox holds up to its CHECK’s nine', () => {
    expect(TURN_PARTS_MAX).toBe(3);
    expect(AGENT_1B_BOUNDS.turnPartsMax).toBe(TURN_PARTS_MAX);
    expect(SETTING_DEFAULTS.agent_turn_max_parts).toBe(TURN_PARTS_MAX);
    const migration = readFileSync(
      join(__dirname, '..', '..', 'src/modules/platform/db/migrations/0159_agent_engine.sql'),
      'utf8',
    );
    expect(migration).toMatch(new RegExp(`"part_no" BETWEEN 1 AND ${OUTBOX_PARTS_MAX}\\b`, 'u'));
  });
});

describe('the joined text — what every reader that never heard of parts keeps reading', () => {
  it('parts joined by a blank line, each trimmed, empty ones gone', () => {
    expect(joinParts([{ kind: 'prose', body: ' Salom! ' }, { kind: 'prose', body: '  ' }, { kind: 'holding', body: HOLD }])).toBe(
      `Salom!${PART_JOIN}${HOLD}`,
    );
    expect(PART_JOIN).toBe('\n\n');
  });

  it('the card draws the separator between parts and NONE for one part — a pre-1b card keeps its digest and its ✅', () => {
    expect(cardTextOf([{ kind: 'prose', body: 'Salom! Necha kub?' }])).toBe('Salom! Necha kub?');
    expect(cardTextOf([{ kind: 'prose', body: 'A' }, { kind: 'holding', body: HOLD }])).toBe(`A${PART_SEPARATOR}${HOLD}`);
  });

  it('the separator is a line no reply writes, and differs from the join — the press approves the split he SAW', () => {
    expect(PART_SEPARATOR).not.toBe(PART_JOIN);
    expect(PART_SEPARATOR).toContain('┄');
    const one = [{ kind: 'prose' as const, body: 'A\n\nB' }];
    const two = [{ kind: 'prose' as const, body: 'A' }, { kind: 'prose' as const, body: 'B' }];
    expect(joinParts(one)).toBe(joinParts(two));
    expect(cardTextOf(one)).not.toBe(cardTextOf(two));
  });
});

describe('composeTurn — the order, the cap, and no word lost', () => {
  it('prose first, then blocks, then the holding line last', () => {
    const turn = composeTurn({ prose: ['Salom!'], blocks: [block('Kod: GS123')], holding: HOLD, max: 3 });
    expect(turn.map((p) => p.kind)).toEqual(['prose', 'block', 'holding']);
    expect(turn[2]!.body).toBe(HOLD);
  });

  it('more prose than room folds the tail into the last part that fits', () => {
    expect(composeTurn({ prose: ['A', 'B', 'C'], holding: HOLD, max: 3 })).toEqual([
      { kind: 'prose', body: 'A' },
      { kind: 'prose', body: `B${PART_JOIN}C` },
      { kind: 'holding', body: HOLD },
    ]);
    expect(composeTurn({ prose: ['A', 'B', 'C'], holding: HOLD, max: 2 })).toEqual([
      { kind: 'prose', body: `A${PART_JOIN}B${PART_JOIN}C` },
      { kind: 'holding', body: HOLD },
    ]);
  });

  it('ONE message a reply (max 1): the words and the holding sentence go together, as an answer', () => {
    expect(composeTurn({ prose: ['A', 'B'], holding: HOLD, max: 1 })).toEqual([
      { kind: 'prose', body: `A${PART_JOIN}B${PART_JOIN}${HOLD}` },
    ]);
  });

  it('a block is never merged and never dropped — its text is re-checked against the fact it quotes', () => {
    const b = block('Manzil: …');
    const turn = composeTurn({ prose: ['Salom!'], blocks: [b], holding: HOLD, max: 2 });
    expect(turn).toEqual([{ kind: 'prose', body: `Salom!${PART_JOIN}${HOLD}` }, b]);
    expect(turn[1]).toBe(b);
  });

  it('blocks that alone fill the cap: every part goes — the documented edge — and reads back as written', () => {
    const blocks = [block('①', 'f1'), block('②', 'f2'), block('③', 'f3')];
    const turn = composeTurn({ prose: ['Salom!'], blocks, holding: HOLD, max: 3 });
    expect(turn.map((p) => p.kind)).toEqual(['prose', 'block', 'block', 'block', 'holding']);
    expect(storedParts(turn)).toEqual(turn);
  });

  it('the code’s parts alone when the model wrote nothing; no holding part without a sentence', () => {
    expect(composeTurn({ prose: ['  ', ''], holding: HOLD, max: 3 })).toEqual([{ kind: 'holding', body: HOLD }]);
    expect(composeTurn({ prose: ['Salom!'], holding: null, max: 3 })).toEqual([{ kind: 'prose', body: 'Salom!' }]);
    expect(composeTurn({ prose: ['Salom!'], holding: '   ', max: 3 })).toEqual([{ kind: 'prose', body: 'Salom!' }]);
    expect(composeTurn({ prose: [], max: 3 })).toEqual([]);
  });

  it('a block passed with no text, or a part that is not a block, is not a block', () => {
    const turn = composeTurn({ prose: ['A'], blocks: [block('  '), { kind: 'prose', body: 'X' }], max: 3 });
    expect(turn).toEqual([{ kind: 'prose', body: 'A' }]);
  });

  it('the cap is clamped to 1…3 — nothing a stored setting says can mean zero messages or four', () => {
    const prose = ['A', 'B', 'C', 'D'];
    expect(composeTurn({ prose, max: 0 })).toHaveLength(1);
    expect(composeTurn({ prose, max: -5 })).toHaveLength(1);
    expect(composeTurn({ prose, max: 2.9 })).toHaveLength(2);
    expect(composeTurn({ prose, max: 7 })).toHaveLength(3);
    expect(composeTurn({ prose, max: Number.NaN })).toHaveLength(3);
  });

  it('every shape: the words in order, the code’s parts intact, the cap kept unless blocks alone fill it, and it reads back', () => {
    const words = ['Bir', 'Ikki', 'Uch', 'To‘rt'];
    for (let max = 1; max <= TURN_PARTS_MAX; max += 1)
      for (let n = 0; n <= words.length; n += 1)
        for (let nb = 0; nb <= 3; nb += 1)
          for (const withHolding of [false, true]) {
            const prose = words.slice(0, n);
            const blocks = Array.from({ length: nb }, (_, i) => block(`Blok ${i + 1}`, `f${i}`));
            const turn = composeTurn({ prose, blocks, holding: withHolding ? HOLD : null, max });
            const label = `max ${max}, ${n} prose, ${nb} blocks, holding ${withHolding}`;

            // The words, in order, none lost (the holding sentence may ride the last prose part).
            const spoken = turn.filter((p) => p.kind === 'prose').map((p) => p.body).join(PART_JOIN);
            const expected = withHolding && spoken.endsWith(HOLD) && !turn.some((p) => p.kind === 'holding') ? [...prose, HOLD] : prose;
            expect(spoken, label).toBe(expected.join(PART_JOIN));

            // Every block is there, byte for byte, as its own part, in the order given.
            expect(turn.filter((p) => p.kind === 'block'), label).toEqual(blocks);

            // The holding sentence is never dropped: its own part, last — or carried by the one prose part.
            if (withHolding) {
              const own = turn.findIndex((p) => p.kind === 'holding');
              if (own >= 0) expect(own, label).toBe(turn.length - 1);
              else expect(spoken.endsWith(HOLD), label).toBe(true);
            } else {
              expect(turn.some((p) => p.kind === 'holding'), label).toBe(false);
            }

            // The order is prose* block* holding?.
            const order = turn.map((p) => p.kind).join(',');
            expect(order, label).toMatch(/^(prose,?)*(block,?)*(holding)?$/u);

            // The cap — unless the blocks alone fill it.
            if (nb < max) expect(turn.length, label).toBeLessThanOrEqual(max);

            // What is stored is what is read back.
            if (turn.length > 0) expect(storedParts(turn), label).toEqual(turn);
          }
  });
});

describe('foldProse and proseOf', () => {
  it('no room is no prose part; room enough keeps every part; too little folds the tail', () => {
    expect(foldProse(['A'], 0)).toEqual([]);
    expect(foldProse([], 2)).toEqual([]);
    expect(foldProse(['A', 'B'], 2)).toEqual(['A', 'B']);
    expect(foldProse(['A', 'B', 'C'], 2)).toEqual(['A', `B${PART_JOIN}C`]);
    expect(foldProse(['A', 'B', 'C'], 1)).toEqual([`A${PART_JOIN}B${PART_JOIN}C`]);
  });

  it('proseOf keeps the model’s parts alone', () => {
    expect(proseOf([{ kind: 'prose', body: 'A' }, block('B'), { kind: 'holding', body: HOLD }])).toEqual([
      { kind: 'prose', body: 'A' },
    ]);
  });
});

describe('storedParts — what a draft’s jsonb holds, read back or refused', () => {
  it('refuses what the code could not send: not a list, empty, longer than the outbox holds', () => {
    expect(storedParts(undefined)).toBeNull();
    expect(storedParts('Salom')).toBeNull();
    expect(storedParts({ kind: 'prose', body: 'A' })).toBeNull();
    expect(storedParts([])).toBeNull();
    const many = Array.from({ length: OUTBOX_PARTS_MAX + 1 }, () => ({ kind: 'prose', body: 'A' }));
    expect(storedParts(many)).toBeNull();
    expect(storedParts(many.slice(0, OUTBOX_PARTS_MAX))).toHaveLength(OUTBOX_PARTS_MAX);
  });

  it('refuses a part of an unknown or reserved kind, an empty body, a non-object', () => {
    expect(storedParts([{ kind: 'file', body: 'A' }])).toBeNull();
    expect(storedParts([{ kind: 'first', body: 'A' }])).toBeNull();
    expect(storedParts([{ kind: 'prose', body: '   ' }])).toBeNull();
    expect(storedParts([{ kind: 'prose', body: 5 }])).toBeNull();
    expect(storedParts([null])).toBeNull();
    expect(storedParts(['A'])).toBeNull();
  });

  it('a block needs its reference — a fact id and an md5 — or the send step could not re-check it', () => {
    expect(storedParts([{ kind: 'block', body: 'A' }])).toBeNull();
    expect(storedParts([{ kind: 'block', body: 'A', blockRef: { factId: '', md5: MD5 } }])).toBeNull();
    expect(storedParts([{ kind: 'block', body: 'A', blockRef: { factId: 'f', md5: 'XYZ' } }])).toBeNull();
    expect(storedParts([{ kind: 'block', body: 'A', blockRef: { factId: 'f', md5: MD5.toUpperCase() } }])).toBeNull();
  });

  it('reads back what was written, and nothing more — stray keys stay behind', () => {
    const raw = [
      { kind: 'prose', body: 'A', extra: 1 },
      { kind: 'block', body: 'B', blockRef: { factId: 'f', md5: MD5, more: true } },
      { kind: 'holding', body: HOLD, blockRef: { factId: 'f', md5: MD5 } },
    ];
    expect(storedParts(raw)).toEqual([
      { kind: 'prose', body: 'A' },
      { kind: 'block', body: 'B', blockRef: { factId: 'f', md5: MD5 } },
      { kind: 'holding', body: HOLD },
    ]);
  });
});

describe('partsOf — the one reading every door asks (the card, the digest, the outbox rows)', () => {
  const parts = [
    { kind: 'prose', body: 'Salom!' },
    { kind: 'holding', body: HOLD },
  ];

  it('his ✏️ words are ONE part — the machine never splits a person’s text', () => {
    expect(partsOf({ proposedBody: joinParts(parts as TurnPart[]), finalBody: '  Mening matnim\n\nikki qator ', policy: { parts } })).toEqual([
      { kind: 'prose', body: 'Mening matnim\n\nikki qator' },
    ]);
    expect(partsOf({ proposedBody: 'A', finalBody: '   ', policy: null })).toEqual([]);
  });

  it('the stored parts while they still MAKE the body', () => {
    expect(partsOf({ proposedBody: `Salom!${PART_JOIN}${HOLD}`, finalBody: null, policy: { parts } })).toEqual(parts);
  });

  it('a body rewritten after the parts were stored sends the body it says, as one part — never parts that say something else', () => {
    expect(partsOf({ proposedBody: `Assalomu alaykum!${PART_JOIN}${HOLD}`, finalBody: null, policy: { parts } })).toEqual([
      { kind: 'prose', body: `Assalomu alaykum!${PART_JOIN}${HOLD}` },
    ]);
  });

  it('a draft written before parts is one prose part — the body', () => {
    expect(partsOf({ proposedBody: ' Salom! ', finalBody: null, policy: {} })).toEqual([{ kind: 'prose', body: 'Salom!' }]);
    expect(partsOf({ proposedBody: 'Salom!', finalBody: null, policy: null })).toEqual([{ kind: 'prose', body: 'Salom!' }]);
    expect(partsOf({ proposedBody: 'Salom!', finalBody: null, policy: { parts: 'garbage' } })).toEqual([
      { kind: 'prose', body: 'Salom!' },
    ]);
  });

  it('no body, no parts', () => {
    expect(partsOf({ proposedBody: null, finalBody: null, policy: { parts } })).toEqual([]);
    expect(partsOf({ proposedBody: '  ', finalBody: null, policy: { parts } })).toEqual([]);
  });
});

describe('the messages and the readings of a turn — what every check reads', () => {
  /** A turn of these messages, as `joinParts` makes its one text: the two arguments every caller passes. */
  const turnOf = (...messages: string[]) => [messages, messages.join(PART_JOIN)] as const;

  it('partTexts: the messages as they go — each trimmed, the empty ones dropped — and they join to the one text', () => {
    const parts: TurnPart[] = [{ kind: 'prose', body: ' Salom! ' }, { kind: 'prose', body: '  ' }, { kind: 'holding', body: HOLD }];
    expect(partTexts(parts)).toEqual(['Salom!', HOLD]);
    expect(partTexts(parts).join(PART_JOIN)).toBe(joinParts(parts));
    expect(partTexts([])).toEqual([]);
  });

  it('messagesOf trusts the messages only while they MAKE the text — a text rewritten alone is the one message it is', () => {
    expect(messagesOf(...turnOf('A', 'B'))).toEqual(['A', 'B']);
    expect(messagesOf(['A', 'B'], 'Boshqa matn')).toEqual(['Boshqa matn']);
    expect(messagesOf(['A', 'B'], 'A B')).toEqual(['A B']);
    expect(messagesOf(['A'], '')).toEqual([]);
    expect(messagesOf([], '')).toEqual([]);
  });

  it('PART_FLOW is a space — never a line break, at which every sentence reader ends a sentence', () => {
    expect(PART_FLOW).toBe(' ');
    expect(PART_FLOW).not.toContain('\n');
  });

  it('one message, or a text rewritten alone, is ONE reading — the text, exactly as before parts', () => {
    expect(readingsOf(['Salom! Necha kub?'], 'Salom! Necha kub?')).toEqual(['Salom! Necha kub?']);
    expect(readingsOf(['Dushanba', 'kuni chiqadi.'], 'Boshqa matn')).toEqual(['Boshqa matn']);
    expect(readingsOf([], '')).toEqual(['']);
  });

  it('a sentence the split cut in two is read whole too: the paragraph reading first, then the running one', () => {
    const [messages, text] = turnOf('Dushanba', "kuni yukingiz yo'lga chiqadi.");
    expect(readingsOf(messages, text)).toEqual([text, "Dushanba kuni yukingiz yo'lga chiqadi."]);
    expect(readingsOf(...turnOf('Ваш груз придёт', 'через 15 дней.'))[1]).toBe('Ваш груз придёт через 15 дней.');
    expect(readingsOf(...turnOf('Narxi', '340 $.'))[1]).toBe('Narxi 340 $.');
    // A figure, a «:» and a lone emoji end no sentence: the next message reads on.
    expect(readingsOf(...turnOf('Narxi 340 $', 'taxminan.'))[1]).toBe('Narxi 340 $ taxminan.');
    expect(readingsOf(...turnOf('Narx:', '340 $.'))[1]).toBe('Narx: 340 $.');
    expect(readingsOf(...turnOf('👍', 'Yuk chiqdi.'))[1]).toBe('👍 Yuk chiqdi.');
  });

  it('messages that END their sentences are one reading — the running reading would be the paragraph one', () => {
    const ends = ['Salom!', 'Necha kub?', 'Rahmat…', 'Yaxshi.»', 'Rahmat!)', '**Tayyor.**', '_Bo‘ldi._', 'Yaxshi. 👍', 'Rahmat! 👍🏻', 'Ok. 👨‍👩‍👧', '好的。', '是吗？', 'شكرا؟'];
    for (const first of ends) expect(readingsOf(...turnOf(first, 'Keyingisi')), first).toEqual([`${first}${PART_JOIN}Keyingisi`]);
  });

  it('a message that OPENS a numbered item starts where an item starts — the line’s head — in the running reading too', () => {
    const items = ['2. Kub', '3) Kg', '(4) Manzil', '5️⃣ Sana', '6 - Telefon', '7 – Shahar', '8 — Ism', '**9.** Kod', '🔹 10. Izoh'];
    for (const item of items) expect(readingsOf(...turnOf('Yuk ma’lumotlari', item)), item).toEqual([`Yuk ma’lumotlari${PART_JOIN}${item}`]);
  });

  it('…and what only LOOKS like a number at a head runs on: a decimal, a dash, a bullet, a count, a year', () => {
    const runs = ['1.5 kg', '— и груз у вас.', '- band', '• band', '15 kunda keladi.', '2026-yil', '100 dona', '3 -kun'];
    for (const next of runs) expect(readingsOf(...turnOf('Yuk', next)), next).toEqual([`Yuk${PART_JOIN}${next}`, `Yuk${PART_FLOW}${next}`]);
  });

  it('three messages: each boundary decided on its own, the accumulated words deciding the sentence', () => {
    expect(readingsOf(...turnOf('Yuk', 'dushanba', 'kuni chiqadi.'))[1]).toBe('Yuk dushanba kuni chiqadi.');
    expect(readingsOf(...turnOf('Salom!', 'Yuk', 'dushanba kuni chiqadi.'))[1]).toBe(`Salom!${PART_JOIN}Yuk dushanba kuni chiqadi.`);
    expect(readingsOf(...turnOf('Yuk', 'tayyor.', 'Rahmat!'))[1]).toBe(`Yuk tayyor.${PART_JOIN}Rahmat!`);
    expect(readingsOf(...turnOf('Ma’lumot', '1. Kub', '2. Kg'))).toEqual([`Ma’lumot${PART_JOIN}1. Kub${PART_JOIN}2. Kg`]);
  });

  it('at most two readings; the paragraph one — the text itself — always first; the running one made of the messages alone', () => {
    const shapes = [['A'], ['A', 'B'], ['A.', 'B'], ['A', 'b', 'c'], ['A', '2. b', 'c.'], ['x y', 'z', '— w']];
    for (const messages of shapes) {
      const text = messages.join(PART_JOIN);
      const readings = readingsOf(messages, text);
      expect(readings.length, messages.join('|')).toBeLessThanOrEqual(2);
      expect(readings[0]).toBe(text);
      if (readings.length === 2) {
        expect(readings[1]).not.toBe(text);
        expect(readings[1]!.split(/ |\n\n/u).join('')).toBe(messages.join('').replaceAll(' ', ''));
      }
    }
  });
});

describe('a composed reply’s parts, and what a draft stores of them', () => {
  it('partsOfReply: a reply with no parts is one prose part — its text, trimmed; no text, no part', () => {
    expect(partsOfReply({ replyText: ' Salom! ' })).toEqual([{ kind: 'prose', body: 'Salom!' }]);
    expect(partsOfReply({ replyText: '   ' })).toEqual([]);
  });

  it('partsOfReply: the parts while they still make the text — a step that rewrote the text alone is one part', () => {
    const parts: TurnPart[] = [{ kind: 'prose', body: 'Salom!' }, { kind: 'holding', body: HOLD }];
    expect(partsOfReply({ replyText: joinParts(parts), parts })).toEqual(parts);
    expect(partsOfReply({ replyText: 'Yangi matn', parts })).toEqual([{ kind: 'prose', body: 'Yangi matn' }]);
  });

  it('partsToStore: one prose part stores nothing — its body says it, as every draft before parts', () => {
    expect(partsToStore([{ kind: 'prose', body: 'Salom!' }])).toBeUndefined();
    expect(partsToStore([])).toBeUndefined();
  });

  it('partsToStore: several parts, or one the code wrote, are stored — as copies', () => {
    const two: TurnPart[] = [{ kind: 'prose', body: 'A' }, { kind: 'prose', body: 'B' }];
    const stored = partsToStore(two);
    expect(stored).toEqual(two);
    expect(stored![0]).not.toBe(two[0]);
    expect(partsToStore([{ kind: 'holding', body: HOLD }])).toEqual([{ kind: 'holding', body: HOLD }]);
    expect(partsToStore([block('Kod: GS123')])).toEqual([block('Kod: GS123')]);
    // …and what is stored reads back as the same turn (`partsOf` of the draft that body and those parts make).
    expect(partsOf({ proposedBody: joinParts(two), finalBody: null, policy: { parts: stored } })).toEqual(two);
  });

  it('draftFromRun: the row a run writes carries its turn — the joined body, and the parts on its policy', () => {
    const run = (replyText: string, parts?: TurnPart[]) => {
      const input = {
        runId: 'run-1',
        ctx: {
          managerUserId: 'user-1',
          peerId: 7n,
          identity: { clientId: null, leadId: null, strength: 'none', codes: [], customerName: 'Ali' },
          anchor: { tgMessageId: 5n, editedAt: null },
          burst: [],
          lastOut: null,
          history: [],
        },
        compose: { replyText, parts, glossUz: '', language: 'uz', category: 'other', confidence: null, nextStep: null, needsOwner: false, ownerQuestion: '', citedMessageRefs: [] },
        policy: { ok: true, blocks: [], warnings: [], ledger: [] },
        memory: {},
        actions: [],
        notes: [],
        noteCodes: [],
      } as unknown as RunDraftInput;
      const d = draftFromRun(input);
      return { body: d.body, parts: (d.policy as { parts?: unknown }).parts, read: partsOf({ proposedBody: d.body, finalBody: null, policy: d.policy }) };
    };
    // Several messages: the body is them joined, the policy keeps them, and the draft reads back as the very turn.
    const two: TurnPart[] = [{ kind: 'prose', body: 'Assalomu alaykum!' }, { kind: 'prose', body: 'Yukingiz necha kub?' }];
    expect(run(joinParts(two), two)).toEqual({ body: joinParts(two), parts: two, read: two });
    const held: TurnPart[] = [{ kind: 'prose', body: 'Narxni aniqlashtiryapman.' }, { kind: 'holding', body: HOLD }];
    expect(run(joinParts(held), held)).toEqual({ body: joinParts(held), parts: held, read: held });
    // One message: nothing beside the body — the row every draft before parts was.
    expect(run('Assalomu alaykum!')).toEqual({ body: 'Assalomu alaykum!', parts: undefined, read: [{ kind: 'prose', body: 'Assalomu alaykum!' }] });
    // A step that rewrote the text and left the parts: the text is the turn, one message, and no stale parts stored.
    expect(run('Boshqa matn', two)).toEqual({ body: 'Boshqa matn', parts: undefined, read: [{ kind: 'prose', body: 'Boshqa matn' }] });
  });
});

describe('rule 3 — what the head asks of a reply', () => {
  it('one message allowed: one message, and nothing about splitting it', () => {
    const one = replyShapeRule(1);
    expect(one).toMatch(/reply_parts'da bitta xabar/u);
    expect(one).not.toMatch(/tagacha alohida xabar|ikki xabarga|bitta xabarda bo'lsin/u);
  });

  it('more allowed: whole sentences in each message, a price message whole by itself, a list in one message', () => {
    const three = replyShapeRule(3);
    expect(three).toMatch(/reply_parts: 1 tadan 3 tagacha alohida xabar/u);
    // agent-policy-first-reply.test.ts measures why: a cut where a sentence ends keeps the ✅, a numbered list cut in
    // two may hold the turn for his eye.
    expect(three).toMatch(/Har xabar butun jumlalardan iborat bo'lsin — bitta jumlani ikki xabarga bo'lma\./u);
    expect(three).toMatch(/ro'yxat bitta xabarda bo'lsin/u);
    expect(three).toMatch(/Narx aytilgan xabar o'zi to'liq bo'lsin/u);
    // The sentences the review pinned stay in both.
    for (const rule of [replyShapeRule(1), three]) expect(rule).toMatch(/Imkon qadar savol belgisi bitta bo'lsin — bir nechtasi ogohlantirish/u);
  });
});

describe('turn.ts stays a leaf — the listener, the page and the run read it', () => {
  it('imports nothing', () => {
    const source = readFileSync(join(__dirname, '..', '..', 'src/modules/wms/agent/turn.ts'), 'utf8');
    expect(source).not.toMatch(/^\s*import\b/mu);
  });
});
