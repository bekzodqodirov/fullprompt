import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { AGENT_WAIT_TTL_MS } from '@/modules/platform/telegram/agent-bot';
import {
  answerHead,
  answeredByWords,
  doerFor,
  heldLine,
  heldWords,
  lostWordsLine,
  placedLine,
  placedWordsRefusal,
  soleReader,
  type CardReader,
} from '@/modules/wms/agent/card-reader';
import { HAND_MS, handMark, handOf, heldByOther } from '@/modules/wms/agent/hand';
import { speakersOf } from '@/modules/wms/agent/speakers';

/**
 * «Siz» on an agent card is only ever whoever DID the thing (stage 1b, review OWN-1). The database half — two copies of
 * one card after every press — is `agent-supervisors.integration.test.ts`; here are the pure rules, and the fence that
 * makes a new sentence of that kind say who reads it.
 */

const BOSS = '0193f0aa-0000-7000-8000-00000000000a';
const DEPUTY = '0193f0aa-0000-7000-8000-00000000000b';
const SEAT = '0193f0aa-0000-7000-8000-0000000000ff';
const reader = (id: string, sole = false): CardReader => ({ id, sole, names: new Map([[BOSS, 'Bekzod'], [DEPUTY, 'Sardor']]) });

describe('who a line of the card names', () => {
  it('«siz» to whoever did it, the other’s name to anybody else — whatever the case of the id', () => {
    expect(doerFor(BOSS, reader(BOSS))).toBe('you');
    expect(doerFor(BOSS.toUpperCase(), reader(BOSS))).toBe('you');
    expect(doerFor(DEPUTY, reader(BOSS))).toEqual({ name: 'Sardor' });
    // Recorded, and nobody by that id any more: a person without a name, never «siz».
    expect(doerFor('0193f0aa-0000-7000-8000-00000000000c', reader(BOSS))).toEqual({ name: null });
  });

  it('a deed nothing recorded the person of is «siz» only where the card has one reader', () => {
    expect(doerFor(null, reader(BOSS, true))).toBe('you');
    expect(doerFor(undefined, reader(BOSS))).toEqual({ name: null });
    // A recorded deed of somebody else is his even on a card with one reader now (the pair was changed since).
    expect(doerFor(DEPUTY, reader(BOSS, true))).toEqual({ name: 'Sardor' });
    // The server's own renders name no reader at all.
    expect(doerFor(DEPUTY, null)).toBe('you');
  });

  it('one reader: a personal number’s holder, the AI number’s supervisor while he has no deputy', () => {
    const facts = (rows: string[]) => ({ seat: SEAT, holder: SEAT, rows: rows.map((userId, i) => ({ userId, rank: i + 1 })) as never });
    expect(soleReader(speakersOf(BOSS, facts([BOSS, DEPUTY])), BOSS)).toBe(true);
    expect(soleReader(speakersOf(SEAT, facts([BOSS])), BOSS)).toBe(true);
    expect(soleReader(speakersOf(SEAT, facts([BOSS, DEPUTY])), BOSS)).toBe(false);
    // Somebody reading a card that is not his — the page, by a super_admin who supervises.
    expect(soleReader(speakersOf(BOSS, facts([])), DEPUTY)).toBe(false);
  });

  it('the words: who has it open, until when, and the way past him — nobody’s name is «siz»', () => {
    const hand = { by: BOSS, until: new Date('2026-11-17T10:40:00Z'), act: 'edit' as const };
    expect(heldLine(hand, 'edit', 'Bekzod', true)).toBe('✏️ Bekzod AI matnini o‘zgartirmoqda — 15:40 gacha siz hech narsa bosmang.');
    // Over words a person had already placed: never «AI matnini» (review F7).
    expect(heldLine(hand, 'edit', 'Bekzod', false)).toBe('✏️ Bekzod kartadagi matnni o‘zgartirmoqda — 15:40 gacha siz hech narsa bosmang.');
    expect(heldLine(hand, 'answer', 'Bekzod', true)).toBe('✍️ Bekzod savolga javob yozmoqda — 15:40 gacha siz hech narsa bosmang.');
    expect(heldLine(hand, 'answered', 'Bekzod', true)).toBe('✍️ Bekzodning javobi olindi — AI mijozga javob yozmoqda.');
    expect(heldLine(null, 'edit', null, true)).toBe('✏️ Hamkasbingiz AI matnini o‘zgartirmoqda — siz hech narsa bosmang.');
    expect(heldWords(hand, 'Bekzod')).toBe('✏️ Bekzod bu javobni o‘zgartirmoqda — 15:40 gacha kuting. Shoshilinch bo‘lsa: «🙋 Suhbat meniki».');
    expect(heldWords({ ...hand, act: 'answer' }, 'Bekzod')).toContain('savolga javob yozmoqda — 15:40 gacha kuting');
    // Each fits the toast Telegram shows (200 characters), a long name included.
    for (const act of ['edit', 'answer', 'answered'] as const) expect(heldWords({ ...hand, act }, 'Q'.repeat(50)).length).toBeLessThanOrEqual(190);
    expect([answerHead('you'), answerHead({ name: 'Sardor' }), answerHead({ name: null })]).toEqual(['Javobingiz', 'Sardorning javobi', 'Berilgan javob']);
  });

  it('whose words stand on the card: the colleague by name, a price as a price, and the way to change them', () => {
    expect(placedLine('Sardor', 'reply')).toBe('✏️ Bu matnni Sardor yozgan — AI emas.');
    expect(placedLine('Sardor', 'price')).toBe('💵 Bu narxni Sardor yozgan.');
    // A text that came without ✏️ over somebody's words: who wrote them, and that ✏️ brings them.
    expect(placedWordsRefusal('Sardor')).toContain('Sardor yozgan matn turibdi — sizning matningiz uning ustiga yozilmadi');
    expect(placedWordsRefusal('Sardor')).toContain('«✏️ O‘zgartirish»');
    expect(placedWordsRefusal(null)).toContain('hamkasbingiz yozgan matn');
    // ✍️ on such a card: it asks for words the card already holds.
    expect(answeredByWords('you')).toContain('o‘zingiz yozgan matn turibdi');
    expect(answeredByWords({ name: 'Sardor' })).toContain('Sardor yozgan matn turibdi');
    expect(answeredByWords({ name: 'Q'.repeat(50) }).length).toBeLessThanOrEqual(190);
  });

  it('what a person wrote and never went: whose, that it did NOT go, and how a price comes back (third check, P3)', () => {
    expect(lostWordsLine('you', 'words', 'Ertaga yozamiz')).toBe('Siz yozgan matn mijozga KETMADI: «Ertaga yozamiz». Tasdiqlanib ulgurmadi — AI yangi javob yozdi.');
    expect(lostWordsLine({ name: 'Sardor' }, 'words', 'Ertaga yozamiz')).toContain('Sardor yozgan matn mijozga KETMADI');
    expect(lostWordsLine({ name: null }, 'words', 'Ertaga yozamiz')).toContain('Kartaga qo‘lda yozilgan matn mijozga KETMADI');
    // 💵 stands under the card the VED's answer came on, and that card went to one of the pair: only its presser is told to press.
    expect(lostWordsLine('you', 'price', '1 250 $')).toContain('«💵 Narx yozaman»ni qayta bosing');
    expect(lostWordsLine({ name: 'Sardor' }, 'price', '1 250 $')).toContain('«💵 Narx yozaman» bilan qayta yoziladi');
    expect(lostWordsLine({ name: 'Sardor' }, 'price', '1 250 $')).not.toContain('bosing');
  });
});

describe('whose hands a draft is in', () => {
  const now = new Date('2026-11-17T09:00:00Z');

  it('the hand lasts as long as the bot waits for the person’s text, and not a minute more', () => {
    expect(HAND_MS).toBe(AGENT_WAIT_TTL_MS);
    const mine = { status: 'editing', policy: { editing: handMark(BOSS, now) } };
    expect(heldByOther(mine, DEPUTY, now)).toMatchObject({ by: BOSS, act: 'edit' });
    expect(heldByOther(mine, DEPUTY, new Date(now.getTime() + HAND_MS - 1))).not.toBeNull();
    expect(heldByOther(mine, DEPUTY, new Date(now.getTime() + HAND_MS))).toBeNull();
    expect(heldByOther(mine, BOSS, now)).toBeNull();
  });

  it('only an OPEN draft is in anybody’s hands, and a mark that names nobody holds nobody', () => {
    const mark = handMark(BOSS, now);
    expect(handOf({ status: 'pending', policy: { editing: mark } })).toBeNull();
    expect(handOf({ status: 'editing', policy: {} })).toBeNull();
    expect(handOf({ status: 'editing', policy: null })).toBeNull();
    expect(handOf({ status: 'editing', policy: { answering: { since: now.toISOString(), until: mark.until } } })).toBeNull();
    expect(handOf({ status: 'editing', policy: { editing: { by: BOSS, until: 'x' } } })).toBeNull();
  });

  it('an answer given is «answered» — one from an earlier ✍️ is not', () => {
    const answering = { since: now.toISOString(), ...handMark(BOSS, now) };
    const at = (iso: string) => ({ status: 'editing', policy: { answering, ownerAnswer: { text: 'x', at: iso, messageId: 1, by: BOSS } } });
    expect(handOf(at('2026-11-17T09:05:00.000Z'))?.act).toBe('answered');
    expect(handOf(at('2026-11-17T08:05:00.000Z'))?.act).toBe('answer');
  });
});

/**
 * A sentence that tells the READER he did something — «suhbatni o‘zingizga oldingiz», «javobingiz olindi» — is true of
 * one person. Every one the module holds is listed by file with why it is said to him: a new one is red until it is
 * drawn per reader (`doerFor`), reworded to name nobody, or classified here on purpose.
 */
const DEED = /o['‘]zingiz(?:ga)?\s+(?:[\p{L}‘’']+\s+){0,3}?[\p{L}‘’']*(?:dingiz|gansiz|yapsiz)|(?:javob|narx|tuzatish|savol)ingiz/iu;

const SAID_TO_HIM: Readonly<Record<string, { n: number; why: string }>> = {
  'card-io.ts': {
    n: 15,
    why: 'the card’s own words to whoever did it — six cancel reasons, three superseded, four lines of an answer or a lesson, 🙋 and ✋: each drawn through `doerFor`, its other reader’s words beside it',
  },
  'card-reader.ts': { n: 1, why: '`answerHead` for «you»' },
  'case-card.ts': { n: 1, why: 'the end of a colleague’s own card, told to the one who wrote the answer (`colleagueEnd` «mine»); anybody else reads the name' },
  'case-answer-job.ts': { n: 2, why: 'the answerer’s own copy of the notice (`doerFor`)' },
  'bot-door.ts': { n: 10, why: 'the bot’s answer to the person who has just pressed or typed — in his own chat (the seventh, «Javobingiz yozilmadi.»: to whoever typed it over a case a colleague had closed, `answerWasLost`); the eighth to the tenth, «hali ketmaydi»: under the answer he has just typed, while the address card, a price or another card of the chat stands in front of it' },
  'colleague-words.ts': { n: 8, why: 'every sentence of the file is said to the one colleague who has just typed or pressed, or whose own answer it is (`COLLEAGUE_ANSWER_*` go to `answeredBy` alone)' },
  'owner-answer.ts': { n: 3, why: 'the refusal of the words he has just typed, in his own chat' },
  'jobs.ts': { n: 1, why: 'the half-hour reminder asks whoever reads it to answer — an instruction, no deed' },
  'system-reply.ts': { n: 2, why: 'said to the CUSTOMER: «savolingiz bo‘lsa, o‘zingiz yozing» after «menga yozmang» (stage 8 P1) — the line and its Uzbek reading on the card' },
  'holding.ts': { n: 1, why: 'said to the CUSTOMER about the customer’s question' },
  // Beside the statements that read it (moved from web-thread.ts, which still exports it).
  'outbox-parts.ts': { n: 1, why: 'a stored marker, never shown (card-io `CANCEL_WORDS` says it in words)' },
};

function deedsIn(path: string): string[] {
  const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const walk = (node: ts.Node) => {
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) && DEED.test(node.text)) found.push(node.text);
    ts.forEachChild(node, walk);
  };
  walk(file);
  return found;
}

describe('every sentence that says «siz … qildingiz» is said to whoever did it', () => {
  const DIR = 'src/modules/wms/agent';
  const found = Object.fromEntries(
    readdirSync(DIR)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => [f, deedsIn(join(DIR, f))] as const)
      .filter(([, d]) => d.length > 0),
  );

  it('the sentences are exactly the classified ones', () => {
    expect(Object.fromEntries(Object.entries(found).map(([f, d]) => [f, d.length])), JSON.stringify(found, null, 1)).toEqual(
      Object.fromEntries(Object.entries(SAID_TO_HIM).map(([f, s]) => [f, s.n])),
    );
  });
});
