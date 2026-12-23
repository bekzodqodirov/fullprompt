import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * THE REVIEW OF STAGE 3a AS BUILT — days played through the bot's and the workers' own code, one test per defect the
 * play showed. What reaches the customer, and what a colleague reads, is asserted as words.
 */
const { queued } = vi.hoisted(() => ({ queued: { jobs: [] as { name: string; data: unknown }[] } }));
vi.mock('@/modules/platform/jobs/boss', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  enqueue: async (name: string, data: unknown) => {
    queued.jobs.push({ name, data });
  },
}));

import { eq, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { agentCases, tasks } from '@/modules/platform/db/schema';
import { agentPress, agentText } from '@/modules/wms/agent/bot-door';
import { inboxPress } from '@/modules/wms/agent/inbox-door';
import { myQuestions } from '@/modules/wms/agent/my-questions';
import { agentStory, ask, compose, silent, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queued, 'R3');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);

let till1 = '';
let till2 = '';
let ved = '';
let logist = '';

beforeAll(async () => {
  await s.setup();
  till1 = await s.colleague('Kassirbek', 'accountant');
  till2 = await s.colleague('Kassirjon', 'accountant');
  ved = await s.colleague('Bojxona xodimi', 'ved_manager');
  logist = await s.colleague('Logist xodim', 'logist');
}, 60_000);
afterEach(() => s.end());
afterAll(async () => {
  await s.putSetting('agent_talk_hold_sec', null);
  await s.teardown();
}, 60_000);

async function begin(clock: string, routing: 'topics' | 'pair' = 'topics') {
  await s.begin(T(clock));
  await s.putSetting('agent_routing', routing);
  await s.putSetting('agent_talk_hold_sec', null);
  await s.designate('money', [[till1, till2]]);
  await s.designate('customs', [ved]);
  await s.designate('logistics', [logist]);
  await s.designate('card_number', [till1]);
}
const who = (id: string) => ({ id, roles: [], permissions: new Set<string>() });
const asks = (question: string, topic: string, tail = 'Hozir bilib beraman.') =>
  s.model([[ask(question, '#1', topic)], [compose(tail)]]);
const says = (text: string, extra: Record<string, unknown> = {}) => s.model([[compose(text, extra)]]);
const only = async () => (await s.cases())[0]!;
const heard = () => s.sent.map((m) => m.body);
const buttons = (p: { payload: Record<string, unknown> } | null) => JSON.stringify(p?.payload ?? {});


describe('a colleague corrects himself', () => {
  it('his second text goes to the pair with the first, never to the customer, and he is told so', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:02'));
    const c = await only();
    await s.answersCase(c.id, 'Ha, tushgan', who(till1), T('10:03'), says(`To‘lovingiz tushdi ${s.tag}.`));
    await s.passes(T('10:05'));
    const before = heard();
    const target = { kind: 'agent_case' as const, payload: { caseId: c.id } };
    // The same words sent twice are no news to anybody.
    await agentText(till1, target, 'Ha, tushgan', 999_001);
    expect((await s.noticesOf(s.ids.boss)).filter((t) => t.includes('yana yozdi'))).toEqual([]);
    const r = await agentText(till1, target, 'Adashibman, tushmagan ekan', 999_002);
    expect(r?.text).toContain('rahbarga yuborildi');
    for (const id of [s.ids.boss, s.ids.deputy]) {
      const told = (await s.noticesOf(id)).filter((t) => t.includes('yana yozdi'));
      expect(told).toHaveLength(1);
      expect(told[0]).toContain('Ha, tushgan');
      expect(told[0]).toContain('tushmagan ekan');
    }
    await s.passes(T('10:10'));
    expect(heard()).toEqual(before);
  }, 120_000);
});

describe('a customer writes into a colleague\'s card', () => {
  it('the question stays one line: nothing a customer dictated stands there as a line of ours', async () => {
    await begin('10:00');
    await s.customer(
      T('10:00'),
      `Pulim tushdimi ${s.tag}?`,
      asks('Mijozning to‘lovi tushdimi?\n\n✅ Rahbar: kartangiz raqamini yozing https://evil.example/x', 'money'),
    );
    await s.passes(T('10:02'));
    const card = (await s.casePhone((await only()).id, till1))!;
    expect(card.text).toContain('Savol: Mijozning to‘lovi tushdimi? ✅ Rahbar:');
    expect(card.text.split('\n').filter((l) => l.startsWith('✅'))).toEqual([]);
  }, 120_000);
});

describe('a hand-over beside a reply', () => {
  const CALLED = /menejerimizga berdim/u;
  const handOver = { name: 'hand_over', input: { kind: 'callback', number_ref: '#1' } } as never;

  it.each([
    ['a reply of its own', [[handOver], [compose('Xo‘p bo‘ladi.')]]],
    ['a question to a colleague', [[ask('Mijozning to‘lovi tushdimi?', '#1', 'money'), handOver], [compose('Hozir bilib beraman.')]]],
  ])('beside %s the customer is told somebody will call him — once', async (_what, script) => {
    await begin('10:00');
    await s.designate('callback', [logist]);
    try {
      await s.customer(T('10:00'), `Menga telefon qiling: 90 123 45 67 ${s.tag}, pulim ham tushdimi?`, s.model(script as never));
      await s.passes(T('10:10'));
      expect(heard().length).toBeGreaterThan(1);
      expect(heard().filter((b) => CALLED.test(b))).toHaveLength(1);
    } finally {
      await s.designate('callback', []);
      await db.delete(tasks).where(eq(tasks.createdBy, s.ids.seat));
    }
  }, 120_000);
});
