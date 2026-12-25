import { describe, expect, it } from 'vitest';
import {
  MIN_N,
  askedPeopleOf,
  besidePeopleOf,
  conversationsOf,
  costOf,
  firstAnswerOf,
  funnelOf,
  medianOf,
  qualityOf,
  withoutMoney,
  type AgentKpi,
  type ChatDay,
  type FunnelLead,
} from '@/modules/wms/agent/kpi';
import { kpiPeriod, versionPeriod } from '@/modules/wms/agent/kpi-period';
import { weeklyEmpty, weeklyText } from '@/modules/wms/agent/weekly';

/** Stage 9 P1/P2: every figure is a literal here — nothing is worked out by the code it is held against. */
const day = (over: Partial<ChatDay> = {}): ChatDay => ({ inbound: 1, sent: 1, person: false, machine: true, waitSec: 60, ...over });
const days = (n: number, over: Partial<ChatDay> = {}) => Array.from({ length: n }, () => day(over));
const lead = (over: Partial<FunnelLead> = {}): FunnelLead => ({ sized: false, quoted: false, code: false, cargo: false, paid: false, ...over });

describe('a thin sample is a count, never a percent', () => {
  it('nineteen conversations have no share, twenty have', () => {
    expect(MIN_N).toBe(20);
    expect(conversationsOf(days(19)).aloneShare).toEqual({ n: 19, value: null });
    expect(conversationsOf([...days(15), ...days(5, { person: true })]).aloneShare).toEqual({ n: 20, value: 75 });
  });

  it('a day on which only the AI wrote, or only the customer did, is no conversation', () => {
    expect(conversationsOf([day(), day({ inbound: 0, waitSec: null }), day({ sent: 0 })]).n).toBe(1);
  });

  it('a reply a person pressed is not «alone»', () => {
    expect(conversationsOf([day(), day({ machine: false })]).alone).toBe(1);
  });

  it('the first answer: median minutes and the share inside two minutes', () => {
    const waits = [...days(12, { waitSec: 90 }), ...days(8, { waitSec: 600 }), day({ waitSec: null })];
    expect(firstAnswerOf(waits)).toEqual({ medianMinutes: { n: 20, value: 1.5 }, fast: { n: 20, value: 60 } });
  });

  it('the median averages the middle two and sorts by number', () => {
    expect(medianOf([10, 9, 100, 1])).toBe(9.5);
    expect(medianOf([])).toBe(0);
  });

  it('questions still open are counted, and only answered ones are timed', () => {
    expect(askedPeopleOf([...Array.from({ length: 20 }, () => 6), null])).toEqual({ n: 21, answered: 20, answerMinutes: { n: 20, value: 6 } });
  });
});

describe('the funnel', () => {
  it('a later step carries every earlier one, and a conversion waits for thirty', () => {
    const leads = [...Array.from({ length: 28 }, () => lead()), lead({ sized: true }), lead({ cargo: true })];
    const funnel = funnelOf(leads);
    expect(funnel.map((row) => row.n)).toEqual([30, 2, 1, 1, 1, 0]);
    expect(funnel[1]!.fromPrevious).toEqual({ n: 30, value: 7 });
    expect(funnel[2]!.fromPrevious).toEqual({ n: 2, value: null });
  });
});

describe('quality, cost and the people beside it', () => {
  it('an unmarked sample is never good', () => {
    const facts = { good: 18, bad: 2, unmarked: 30, calcs: 0, calcsReturned: 0, compared: 0, bigger: 0 };
    expect(qualityOf(facts).goodShare).toEqual({ n: 20, value: 90 });
  });

  it('dollars per conversation only from twenty', () => {
    expect(costOf({ calls: 1, usd: 4, unpriced: 0 }, 19, 1).perConversation.value).toBeNull();
    expect(costOf({ calls: 1, usd: 4, unpriced: 0 }, 20, 1).perConversation.value).toBe(0.2);
  });

  it('a comparison needs twenty on BOTH sides', () => {
    const cargo = (receipts: number, m3: number) => ({ receipts, kg: 0, m3 });
    const none = { n: 0, value: null };
    const people = { cargo: [cargo(20, 40), cargo(25, 60), cargo(3, 900)], contact: [] };
    expect(besidePeopleOf({ cargo: cargo(20, 30), contact: none }, people).m3).toEqual({ ai: 30, people: 50, sellers: 2 });
    expect(besidePeopleOf({ cargo: cargo(19, 30), contact: none }, people).m3).toBeNull();
  });
});

describe('the period in the address bar', () => {
  // 20:30 UTC on Sunday the 15th is 01:30 on Monday the 16th in Tashkent.
  const now = new Date('2026-11-15T20:30:00Z');
  it.each([
    ['bu-hafta', '2026-11-16', '2026-11-16'],
    ['otgan-hafta', '2026-11-09', '2026-11-15'],
    ['bu-oy', '2026-11-01', '2026-11-16'],
    ['otgan-oy', '2026-10-01', '2026-10-31'],
  ])('%s', (key, dan, gacha) => {
    expect(kpiPeriod(key, now)).toEqual({ key, dan, gacha });
  });
  it('January looks back into December, and an unknown word is this month', () => {
    expect(kpiPeriod('otgan-oy', new Date('2027-01-05T06:00:00Z'))).toMatchObject({ dan: '2026-12-01', gacha: '2026-12-31' });
    expect(kpiPeriod("'; drop", now).key).toBe('bu-oy');
  });
});

const facts = (over: Partial<AgentKpi> = {}): AgentKpi => ({
  from: '2026-11-09',
  to: '2026-11-15',
  since: '2026-10-01',
  seatId: 'seat',
  conversations: { n: 40, alone: 30, aloneShare: { n: 40, value: 75 } },
  firstAnswer: { medianMinutes: { n: 40, value: 1.5 }, fast: { n: 40, value: 60 } },
  asked: { n: 5, answered: 4, answerMinutes: { n: 4, value: null } },
  funnel: funnelOf([lead({ sized: true }), lead()]),
  results: { ltl: { receipts: 3, kg: 900, m3: 7.5 }, ftl: { receipts: 0, kg: 0, m3: 0 }, firstContactMinutes: { n: 2, value: null } },
  beside: null,
  quality: qualityOf({ good: 4, bad: 1, unmarked: 2, calcs: 6, calcsReturned: 1, compared: 3, bigger: 1 }),
  cost: { calls: 90, usd: 3.5, unpriced: 2, perConversation: { n: 40, value: 0.088 }, won: 1 },
  ...over,
});

describe('the Monday message', () => {
  it('says the week, and the week before it in brackets', () => {
    const before = facts({ conversations: { n: 31, alone: 10, aloneShare: { n: 31, value: 32 } } });
    const text = weeklyText('2026-11-09', facts(), before, 'https://x/suhbatlar/ai/korsatkichlar');
    expect(text).toContain('🤖 AI haftasi · 09.11–15.11');
    expect(text).toContain('💬 Suhbat: 40 (31)');
    expect(text).toContain('Odamsiz bitgani: 75% (32%)');
    expect(text).toContain('📦 AI mijozlarining yuki (LTL): 7.5 m³, 900 kg, 3 ta prixod');
    expect(text).toContain('💵 AI xarajati: $3.50 ($3.50), yutilgan lid 1 ta');
    expect(text).toContain('⚠ 2 ta so‘rov narxi noma’lum');
    expect(text.endsWith('https://x/suhbatlar/ai/korsatkichlar')).toBe(true);
  });

  it('the first week has no brackets and no «before»', () => {
    const text = weeklyText('2026-11-09', facts(), null, null);
    expect(text).not.toContain('Qavsda');
    expect(text).toContain('💬 Suhbat: 40\n');
  });

  it('a reader without the money has no such line at all', () => {
    const text = weeklyText('2026-11-09', withoutMoney(facts()), withoutMoney(facts()), null);
    expect(text).not.toMatch(/\$|💵|xarajat/u);
  });

  it('a thin week is said in words, never as a percent', () => {
    const text = weeklyText('2026-11-09', withoutMoney(facts({ conversations: conversationsOf(days(7)), firstAnswer: firstAnswerOf(days(7)) })), null, null);
    expect(text).toContain('Odamsiz bitgani: kam ma’lumot (7 ta');
    expect(text).not.toContain('%');
  });

  it('no seat and an unread block are said, never a zero', () => {
    const text = weeklyText('2026-11-09', facts({ seatId: null, conversations: null, funnel: null, results: null }), null, null);
    expect(text).toContain('AI o‘rni tanlanmagan');
    expect(text).toContain('💬 Suhbat: o‘qib bo‘lmadi');
  });

  it('says what it told, read and handed on — and a week stored before those figures existed has no such lines', () => {
    const work = {
      told: { n: 9, byKind: [{ kind: 'table' as const, n: 9 }], corrected: 2 },
      files: { n: 6, read: 5, unread: 1, wrong: 0, readbacks: { n: 3, confirmed: 2, corrected: 1 } },
      handed: { codes: { asked: 4, opened: 3 }, byTopic: [{ topic: 'supervisor' as const, n: 2, done: 1 }, { topic: 'calls' as const, n: 3, done: 3 }], complaints: 1 },
      uses: [{ action: 'talk' as const, n: 40, byPerson: 3, mistakes: 2 }],
    } as unknown as Partial<AgentKpi>;
    const lines = weeklyText('2026-11-09', facts(work), facts({ told: { n: 7, byKind: [], corrected: 0 } }), null).split('\n');
    expect(lines).toContain('🏷 Narx aytdi: 9 (7), keyin tuzatildi 2');
    expect(lines).toContain('📎 Fayl keldi: 6, o‘qidi 5');
    expect(lines).toContain('🔑 Mijoz kodi so‘radi: 4, ochildi 3');
    expect(lines).toContain('🤝 Hamkasblarga ish berdi: 5, bajarildi 4');
    expect(lines).toContain('❗ Shikoyat: 1');
    expect(lines).toContain('⚠ Xato deb belgilangan ishlari: 2');
    expect(weeklyText('2026-11-09', facts(), null, null)).not.toMatch(/🏷|📎|🔑|🤝|❗/u);
  });

  it('a figure that could not be read is said, never left out', () => {
    const text = weeklyText('2026-11-09', facts({ told: null, files: null, handed: null, uses: null }), null, null);
    expect(text.match(/: o‘qib bo‘lmadi/gu)).toHaveLength(4);
  });

  it('a silent week, or one before its first word, is not worth a message; an unread one is not silent', () => {
    const quiet = facts({ conversations: conversationsOf([]), funnel: funnelOf([]), results: { ...facts().results!, ltl: { receipts: 0, kg: 0, m3: 0 } } });
    expect(weeklyEmpty(quiet)).toBe(true);
    expect(weeklyEmpty(facts({ since: null, conversations: null }))).toBe(true);
    expect(weeklyEmpty(facts({ since: '2026-11-20', conversations: null }))).toBe(true);
    expect(weeklyEmpty(facts({ conversations: null }))).toBe(false);
    expect(weeklyEmpty(facts())).toBe(false);
  });
});

describe('«v14 dan beri»', () => {
  const versions = [
    { id: 14, firstSeenAt: new Date('2026-12-20T20:30:00Z') }, // 01:30 on the 21st in Tashkent
    { id: 13, firstSeenAt: new Date('2026-12-01T08:00:00Z') },
  ];
  const now = new Date('2026-12-24T03:00:00Z');

  it('from the Tashkent day it first wrote, to today', () => {
    expect(versionPeriod('14', versions, now)).toEqual({ version: versions[0], dan: '2026-12-21', gacha: '2026-12-24' });
  });

  it('a number that is none of them is no period', () => {
    for (const raw of [undefined, '', '12', '014', "14' OR 1=1", 'v14']) expect(versionPeriod(raw, versions, now)).toBeNull();
  });
});
