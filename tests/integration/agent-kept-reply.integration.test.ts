import 'dotenv/config';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Two things a person or the model has already WRITTEN, and that used to wait or vanish with nobody told:
 *
 * - his ✍️ answer to a question, held for a ✅ because the customer wrote on meanwhile — the card gave no reason and the
 *   receipt had promised «AI javob yozmoqda» (third check, R4);
 * - a finished reply put beside a question the code refused: the model was given one more round, answered it with plain
 *   text, and the run ended as an error with the reply thrown away (R8).
 */
const queue = vi.hoisted(() => ({ jobs: [] as { name: string; data: unknown }[] }));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async (name: string, data: unknown) => {
    queue.jobs.push({ name, data });
    return null;
  }),
}));

import { eq } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { agentRuns } from '@/modules/platform/db/schema';
import { ANSWER_TAKEN, ANSWER_TAKEN_NO_KB, CASE_ANSWER_TAKEN } from '@/modules/wms/agent/bot-door';
import { handleInbound } from '@/modules/wms/agent/run';
import type { DraftPolicyJson } from '@/modules/wms/agent/types';
import { agentStory, ask, compose, plus, silent, storyAt, storyDay, type Step } from '../fixtures/agent-story';

const s = agentStory(queue, 'SQ');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);

beforeAll(() => s.setup(), 60_000);
afterEach(() => s.end());
afterAll(() => s.teardown(), 60_000);

const says = (text: string, extra: Record<string, unknown> = {}) => s.model([[compose(`${text} ${s.tag}.`, extra)]]);
const texts = () => s.sent.map((m) => m.body);

describe('his answer that waits for a ✅ says so', () => {
  const PRESS = 'Mijoz bu orada yana yozdi — ✅ bosing';

  it('on its card, while it waits — and no longer once it has gone', async () => {
    await s.begin(T('10:00'));
    await s.customer(T('10:00'), `Deklaratsiyani o‘zim topshirsam bo‘ladimi ${s.tag}?`, s.model([[ask('Mijoz deklaratsiyani o‘zi topshirmoqchi, mumkinmi?')], [silent()]]));
    await s.passes(T('10:05'));
    // One more line of his, answered by itself — and the question still stands.
    await s.customer(T('10:20'), `Yana bir savol: ombor yakshanba ishlaydimi ${s.tag}?`, says('Yakshanbadan tashqari har kuni ishlaymiz'));
    await s.passes(T('10:25'));
    const [c] = await s.cases();
    const said = await s.answersCase(c!.id, 'Ha, o‘zi topshirsa bo‘ladi', s.boss, T('10:41'), says('Ha, o‘zingiz topshirsangiz bo‘ladi'));
    const relay = (said.out as { draftId?: string }).draftId!;
    await s.passes(T('10:50'));
    expect((await s.draft(relay)).status).toBe('pending');
    expect(await s.verdict(relay)).toMatchObject({ eligible: false, reasons: expect.arrayContaining(['answer_stale']) });
    expect(await s.cardOf(relay)).toContain(PRESS);

    expect(await s.presses('send', relay, s.boss, T('10:55'))).toMatchObject({ ok: true });
    await s.passes(T('11:00'));
    expect(texts().at(-1)).toContain('o‘zingiz topshirsangiz bo‘ladi');
    expect(await s.cardOf(relay)).not.toContain(PRESS);
  }, 180_000);

  it('…and never on a card with no ✅ to press: the policy refused its words', async () => {
    await s.begin(T('10:00'));
    await s.customer(T('10:00'), `Deklaratsiyani o‘zim topshirsam bo‘ladimi ${s.tag}?`, s.model([[ask('Mijoz deklaratsiyani o‘zi topshirmoqchi, mumkinmi?')], [silent()]]));
    await s.passes(T('10:05'));
    await s.customer(T('10:20'), `Yana bir savol: ombor yakshanba ishlaydimi ${s.tag}?`, says('Yakshanbadan tashqari har kuni ishlaymiz'));
    await s.passes(T('10:25'));
    // The model puts a price into his answer that he never wrote: the card stays his to rewrite, with no button to press.
    const said = await s.answersCase((await s.cases())[0]!.id, 'Ha, o‘zi topshirsa bo‘ladi', s.boss, T('10:41'), says('Ha, o‘zingiz topshirsangiz bo‘ladi, narxi 900 $'));
    const relay = (said.out as { draftId?: string }).draftId!;
    expect(await s.draft(relay)).toMatchObject({ status: 'pending', blocked: true });
    expect(await s.verdict(relay)).toMatchObject({ reasons: expect.arrayContaining(['answer_stale']) });
    expect(await s.cardOf(relay)).not.toContain(PRESS);
  }, 120_000);

  it('an answer nobody wrote past carries no such line, and goes by itself', async () => {
    await s.begin(T('10:00'));
    await s.customer(T('10:00'), `Deklaratsiyani o‘zim topshirsam bo‘ladimi ${s.tag}?`, s.model([[ask('Mijoz deklaratsiyani o‘zi topshirmoqchi, mumkinmi?')], [silent()]]));
    await s.passes(T('10:05'));
    const said = await s.answersCase((await s.cases())[0]!.id, 'Ha, o‘zi topshirsa bo‘ladi', s.boss, T('10:10'), says('Ha, o‘zingiz topshirsangiz bo‘ladi'));
    expect(await s.cardOf((said.out as { draftId?: string }).draftId!)).not.toContain(PRESS);
    await s.passes(T('10:20'));
    expect(texts().at(-1)).toContain('o‘zingiz topshirsangiz bo‘ladi');
  }, 120_000);

  it('the receipt under his answer promises neither: it may go by itself, or ask him for a ✅', () => {
    for (const receipt of [ANSWER_TAKEN, ANSWER_TAKEN_NO_KB, CASE_ANSWER_TAKEN]) expect(receipt).toMatch(/o‘zi ketadi yoki .*✅/);
  });
});

describe('a finished reply beside a refused question is not thrown away', () => {
  const REPLY = 'Ha, kiyim olib kelamiz, ombor har kuni ochiq';
  /** A question with a price in it — refused, as every one is. */
  const refused = (): Step => ask('Mijoz 500 $ ga rozi, shu narxda olamizmi?');
  const beside = (after: 'text' | 'throw') => s.model((n) => (n === 0 ? [refused(), compose(`${REPLY} ${s.tag}.`)] : after));

  it.each(['text', 'throw'] as const)('the round after it ends in nothing (%s): the reply comes to him as a card, with the question', async (after) => {
    await s.begin(T('10:00'));
    const r = await s.customer(T('10:00'), `Kiyim olib kelasizmi ${s.tag}?`, beside(after));
    expect(r.out).toMatchObject({ outcome: 'draft' });
    const d = await s.draft(r.draftId!);
    expect(d).toMatchObject({ status: 'pending', needsOwner: true, proposedBody: `${REPLY} ${s.tag}.` });
    expect(d.ownerQuestion).toContain('shu narxda olamizmi');
    expect((d.policy as Partial<DraftPolicyJson>).forcedQuestion).toBeUndefined();
    // Never by itself: nobody has answered what it asked.
    await s.passes(T('10:20'));
    expect(texts().some((t) => t.includes(REPLY))).toBe(false);
    expect(s.rings.some((x) => x.type === 'AgentDraft' && !x.silent && x.to === s.ids.boss)).toBe(true);
    expect(await s.presses('send', r.draftId!, s.boss, T('10:21'))).toMatchObject({ ok: true });
    await s.passes(T('10:25'));
    expect(texts().at(-1)).toContain(REPLY);
  }, 120_000);

  it('the rounds run out, or the run’s own clock does: the same card', async () => {
    const looksUp: Step = { name: 'kb_search', input: { query: 'kiyim' } };
    await s.begin(T('10:00'));
    const r = await s.customer(T('10:00'), `Kiyim olib kelasizmi ${s.tag}?`, s.model((n) => (n === 0 ? [refused(), compose(`${REPLY} ${s.tag}.`)] : [looksUp])));
    expect(await s.draft(r.draftId!)).toMatchObject({ status: 'pending', needsOwner: true, proposedBody: `${REPLY} ${s.tag}.` });

    // The second answer comes after a hundred seconds, past the wall the loop keeps for itself.
    const anchor = await s.says(T('10:05'), `Ombor qachon ochiq ${s.tag}?`);
    let at = plus(T('10:05'), 12_000);
    const slow = s.model((n) => {
      if (n === 0) return [refused(), compose(`Ombor har kuni ochiq ${s.tag}.`)];
      at = plus(at, 100_000);
      return [looksUp];
    });
    const out = await handleInbound({ managerUserId: s.ids.seat, peerId: String(s.peer), anchorTgMessageId: String(anchor), origin: 'live' }, { callModel: slow, now: () => at });
    expect(out).toMatchObject({ outcome: 'draft' });
    expect(s.seen).toHaveLength(2);
    expect(await s.draft(out.outcome === 'draft' ? out.draftId : '')).toMatchObject({ needsOwner: true, proposedBody: `Ombor har kuni ochiq ${s.tag}.` });
  }, 120_000);

  it('a tool’s long answer is kept without half an emoji: postgres refuses one, and with it the run’s whole ledger row', async () => {
    await s.begin(T('10:00'));
    // The checklist repeats the goods’ name back: «« + 498 letters, and the emoji is units 499-500 of the answer.
    const checklist: Step = {
      name: 'calc_checklist',
      input: { section: 'podklyuch', goods: [{ name: `${'x'.repeat(498)}😀 kiyim`, quantity: 4321, unit: 'dona', weight_kg: null }] },
    };
    const r = await s.customer(T('10:00'), `Kiyim olib kelasizmi ${s.tag}?`, s.model([[checklist], [compose(`${REPLY} ${s.tag}.`)]]));
    expect(r.out).toMatchObject({ outcome: 'draft' });
    const [run] = await db.select().from(agentRuns).where(eq(agentRuns.id, (await s.draft(r.draftId!)).runId!));
    // Its outcome, its tokens and its calls: what the gate judges a reply by, and whether this run has read the line.
    expect(run).toMatchObject({ outcome: 'draft', toolCalls: [{ name: 'calc_checklist', ok: false, text: `«${'x'.repeat(498)}` }] });
    await s.passes(T('10:05'));
    expect(texts()).toEqual([`${REPLY} ${s.tag}.`]);
  }, 120_000);

  it('a round that ends in a reply is that reply, as before', async () => {
    await s.begin(T('10:00'));
    const r = await s.customer(T('10:00'), `Kiyim olib kelasizmi ${s.tag}?`, s.model([[refused(), compose(`${REPLY} ${s.tag}.`)], [compose(`Ha, olib kelamiz ${s.tag}.`)]]));
    expect(await s.draft(r.draftId!)).toMatchObject({ needsOwner: false, proposedBody: `Ha, olib kelamiz ${s.tag}.` });
    await s.passes(T('10:05'));
    expect(texts()).toEqual([`Ha, olib kelamiz ${s.tag}.`]);
  }, 120_000);
});
