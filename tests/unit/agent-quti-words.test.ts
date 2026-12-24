import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { workDaysRange, workHoursRange } from '@/modules/platform/settings/service';
import { escapesIntake } from '@/modules/platform/telegram/staff-bot';
import { BOT_INBOX_EMPTY, BOT_INBOX_LINES, botInboxText } from '@/modules/wms/agent/bot-inbox';
import type { InboxCounts, InboxRow } from '@/modules/wms/agent/inbox';
import { askedCounts, casesHappened, morningCaseLines, waitWords, type AskedRow, type MorningCases } from '@/modules/wms/agent/morning-cases';
import { basisOf } from '@/modules/wms/agent/sample';

const read = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const ALL_DAY = { hours: workHoursRange('00:00-23:59')!, days: workDaysRange('1-7')! };

const row = (over: Partial<InboxRow>): InboxRow => ({
  kind: 'savol', source: 'case', id: 'x', topic: 'logistics', label: 'GS777', text: 'Yuk qachon keladi?',
  waitsOn: [], since: new Date('2026-12-16T05:00:00Z'), minutes: 60, chatHref: null, buttons: [], ...over,
});
const counts = (over: Partial<InboxCounts>): InboxCounts => ({ savol: 0, ruxsat: 0, shikoyat: 0, tekshiruv: 0, signal: 0, mine: 0, ...over });

describe('/aiquti — the message', () => {
  it('nothing waits: it says so, and offers no button', () => {
    expect(botInboxText(counts({}), [], 'https://x.uz/ai-savollar')).toBe(BOT_INBOX_EMPTY);
  });

  it('the oldest first, at most five, the page’s address last', () => {
    const rows = Array.from({ length: 8 }, (_, i) => row({ id: String(i), text: `savol-${i}`, since: new Date(Date.UTC(2026, 11, 16, 8 - i)) }));
    const text = botInboxText(counts({ savol: 8 }), rows, 'https://x.uz/ai-savollar');
    expect(text.match(/savol-\d/gu)).toEqual(['savol-7', 'savol-6', 'savol-5', 'savol-4', 'savol-3']);
    expect(BOT_INBOX_LINES).toBe(5);
    expect(text.split('\n').at(-1)).toBe('https://x.uz/ai-savollar');
  });

  it('is typed in the middle of a collection and still answered: escape, menu and ladder are three halves of one door', () => {
    expect(escapesIntake('/aiquti')).toBe(true);
    const commands = read('src/modules/platform/telegram/commands.ts');
    expect(commands).toContain("command: 'aiquti'");
    expect(commands).toContain('aiQutiFor(');
    const ladder = read('src/modules/platform/telegram/staff-handlers.ts');
    const at = ladder.indexOf("'/aiquti'");
    expect(at).toBeGreaterThan(0);
    // Before the one-message waits (they delete on read) and before the paid assistant.
    expect(at).toBeLessThan(ladder.lastIndexOf('takeTaskPending('));
    // …and never awaited on the bot's one poller (#706).
    expect(ladder).toMatch(/\n {6}answerAiQuti\(chatId\);/u);
    expect(ladder.slice(ladder.indexOf('function answerAiQuti(')).split('\n}')[0]).toContain('void (async () => {');
  });
});

const asked = (over: Partial<AskedRow>): AskedRow => ({ topic: 'logistics', status: 'open', from: null, answeredAt: null, climbed: false, ...over });
const at = (min: number) => new Date(Date.UTC(2026, 11, 15, 6, min));
const none: MorningCases = { asked: 0, answered: 0, minutes: null, climbed: 0, expired: 0, handovers: 0, waiting: { n: 0, oldest: null }, complaints: 0, unreachable: [] };

describe('the morning line about colleagues', () => {
  it('a hand-over is no question, and the middle answer’s time is said, not the average', () => {
    const c = askedCounts(
      [
        asked({ status: 'relayed', from: at(0), answeredAt: at(5) }),
        asked({ status: 'relayed', from: at(0), answeredAt: at(9) }),
        asked({ status: 'relayed', from: at(0), answeredAt: at(59) }),
        asked({ status: 'expired', climbed: true }),
        asked({ topic: 'callback' }),
      ],
      ALL_DAY,
    );
    expect(c).toEqual({ asked: 4, answered: 3, minutes: 9, climbed: 1, expired: 1, handovers: 1 });
  });

  it('nothing between the AI and the staff: not one word, and no line of its own', () => {
    expect(morningCaseLines(none)).toEqual([]);
    expect(morningCaseLines(null)).toEqual([]);
    expect(casesHappened(none)).toBe(false);
    expect(casesHappened({ ...none, handovers: 1 })).toBe(true);
  });

  it('the words a person reads', () => {
    expect(
      morningCaseLines({
        asked: 6, answered: 5, minutes: 9, climbed: 1, expired: 0, handovers: 2,
        waiting: { n: 1, oldest: { topic: 'logistics', who: 'Aziz', minutes: 200 } },
        complaints: 1,
        unreachable: [{ topic: 'warehouse', name: 'Olim', why: 'no_chat' }],
      }),
    ).toEqual([
      'Hamkasblarga 6 savol: 5 tasiga javob keldi (odatda 9 daqiqada), 1 tasi rahbarga chiqdi.',
      'Xodimga topshirilgan mijozlar: 2.',
      'Hozir hamkasb javobi kutilmoqda: 1 (eng eskisi — logistika, Aziz, 3 soat).',
      'Yopilmagan shikoyat: 1.',
      '⚠️ Xabar yetib bormaydi: sklad — Olim (Telegram ulanmagan).',
    ]);
    expect(waitWords(0)).toBe('1 daqiqa');
  });
});

describe('what a sampled reply stands on', () => {
  const c = { topic: 'money', who: 'Hisobchi', question: '500 $ keldimi?', answer: '500 $ keldi, karta 8600123412341234' };
  it('a stored answer is masked for a reader of no client price, and a card number is its last four for everybody', () => {
    const all = basisOf({ fromAnswer: { colleague: {} } }, c, false, 'all');
    expect(all).toMatchObject({ kind: 'colleague', who: 'Hisobchi', answer: '500 $ keldi, karta •••• 1234' });
    for (const sight of ['own', 'none'] as const) expect(JSON.stringify(basisOf({ fromAnswer: { colleague: {} } }, c, false, sight))).not.toContain('500');
  });
  it('the other four', () => {
    expect(basisOf({ fromAnswer: {} }, null, true, 'all').kind).toBe('owner');
    expect(basisOf({ calcAnswer: { requestId: 'r' } }, null, true, 'all').kind).toBe('calc');
    expect(basisOf({}, null, true, 'all').kind).toBe('price');
    expect(basisOf(null, null, false, 'all').kind).toBe('talk');
  });
});
