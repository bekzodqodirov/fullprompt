import 'dotenv/config';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CallModel } from '@/modules/platform/ai/model';

/**
 * A reply that WAITS — two minutes for a price, a ✅, the morning — while the customer goes on writing. «Xo‘p, kutaman»
 * is a new line in Telegram and nothing to answer: the run that read it said so (`reply_needed: false`), and until this
 * file the reply stayed tied to the older question and died at its send — «mijoz yana yozdi» — with nobody left to
 * answer it. Now the silent run says it read the line, and the reply answers to the newest line that was READ.
 *
 * Told as whole conversations (`fixtures/agent-story.ts`): what counts is what the customer was sent and what rang.
 */
const queue = vi.hoisted(() => ({ jobs: [] as { name: string; data: unknown }[] }));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async (name: string, data: unknown) => {
    queue.jobs.push({ name, data });
    return null;
  }),
}));

/** Something that happens in the MIDDLE of a press — at the first read of the bridge, or of the chat's quiet hours. */
const during = vi.hoisted(() => ({ guard: null as (() => Promise<void>) | null, window: null as (() => Promise<void>) | null }));
const once = async (at: 'guard' | 'window') => {
  const run = during[at];
  during[at] = null;
  await run?.();
};
vi.mock('@/modules/wms/crm/account-guard', async (original) => {
  const real = await original<typeof import('@/modules/wms/crm/account-guard')>();
  return { ...real, readGuard: async (...args: Parameters<typeof real.readGuard>) => (await once('guard'), real.readGuard(...args)) };
});
vi.mock('@/modules/wms/agent/send-window', async (original) => {
  const real = await original<typeof import('@/modules/wms/agent/send-window')>();
  return { ...real, sendWindowFor: async (...args: Parameters<typeof real.sendWindowFor>) => (await once('window'), real.sendWindowFor(...args)) };
});

import { agentStory, ask, compose, plus, silent, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queue, 'KU');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);
const SEC = 1000;
const MIN = 60 * SEC;

beforeAll(() => s.setup(), 60_000);
afterEach(() => {
  during.guard = during.window = null;
  s.end();
});
afterAll(() => s.teardown(), 60_000);

const ASKS_PRICE = 'Yiwudan Toshkentga 5 kub 1000 kg kiyim bor, yo‘lkira qancha bo‘ladi?';
/** The model prices the truck with its tool and says the tool's figure. */
const prices = (tail = ''): CallModel =>
  s.model((n, req) => {
    const last = JSON.stringify(req.messages.at(-1), (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v));
    if (!last.includes('tool_result')) return [{ name: 'yolkira_estimate', input: { weight_ref: 'w1', volume_ref: 'v1' } }];
    const usd = /(\d[\d\s,]*) ?\$/.exec(last)?.[1]?.trim() ?? '0';
    return [compose(`5 kub, 1000 kg yukingiz uchun Toshkentgacha yo‘lkira taxminan ${usd} $ bo‘ladi. Boj va QQS alohida.${tail}`, { category: 'price' })];
  });
const quiet = () => s.model([[silent()]]);
const says = (text: string, extra: Record<string, unknown> = {}) => s.model([[compose(text, extra)]]);
/** The words the AI is shown of a reply that has not gone (prompt `waitingReplyLines`). */
const TOLD = 'HALI KETMAGAN JAVOBING';
const rang = () => s.rings.filter((r) => r.type === 'AgentDraft' && !r.silent && r.to === s.ids.boss);

describe('a line that needs no answer does not kill the reply that still waits', () => {
  it('«Xo‘p, kutaman» while the price counts down: it goes at its own hour, once, and nobody rings again', async () => {
    await s.begin(T('10:00'));
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    const due = (await s.verdict(first.draftId!))!.dueAt!;
    const second = await s.customer(T('10:01'), 'Xo‘p, kutaman', quiet());
    expect(second.out).toMatchObject({ outcome: 'no_reply' });
    // The two minutes are not restarted: the hour the card named stands.
    expect((await s.verdict(first.draftId!))!.dueAt).toEqual(due);
    // The card was redrawn in place, with the line he wrote since.
    expect(await s.cardOf(first.draftId!)).toMatch(/yo‘lkira qancha bo‘ladi[\s\S]*Xo‘p, kutaman/);

    await s.passes(T('10:20'));
    expect(s.sent.map((m) => m.body)).toEqual([expect.stringMatching(/taxminan .* \$ bo‘ladi/)]);
    expect(s.sent[0]!.at.getTime() - due.getTime()).toBeLessThan(3 * MIN);
    expect(rang()).toHaveLength(1);
  }, 120_000);

  it('…and a price that waits for a ✅ goes with the ✅ pressed ten minutes later', async () => {
    await s.begin(T('10:00'), { tariff: false });
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    await s.customer(T('10:01'), 'Xo‘p, kutaman', quiet());
    // He may write on as long as nothing needs an answer: the second line moves it again.
    await s.customer(T('10:05'), 'Mayli unda, kutib turaman', quiet());
    expect(await s.presses('send', first.draftId!, s.boss, T('10:11'))).toMatchObject({ ok: true });
    await s.passes(T('10:20'));
    expect(s.sent).toHaveLength(1);
    expect(rang()).toHaveLength(1);
  }, 120_000);

  it('a reply approved at night and held to the morning survives «Kutaman» at 23:10 and goes at half past eight', async () => {
    await s.begin(T('19:30'), { tariff: false });
    const first = await s.customer(T('19:30'), ASKS_PRICE, prices());
    expect(await s.presses('send', first.draftId!, s.boss, T('22:10'))).toMatchObject({ ok: true });
    await s.passes(T('23:00'));
    expect(s.sent).toHaveLength(0);
    await s.customer(T('23:10'), 'Mayli, kutaman', quiet());
    await s.passes(T('08:45', 1), { coarse: 60 });
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]!.at.getTime()).toBeGreaterThanOrEqual(T('08:30', 1).getTime());
  }, 180_000);

  it('a turn with a holding line: the price moves, the line «so‘rab beraman» stays on the question it was said for', async () => {
    await s.begin(T('19:30'), { tariff: false });
    const answers = prices();
    const both: CallModel = async (req) => {
      const r = await answers(req);
      // The question goes to a person beside the price.
      if (r.content.some((b) => b.type === 'tool_use' && b.name === 'compose_reply')) return r;
      return { ...r, content: [...r.content, { type: 'tool_use', id: 'ask', name: 'ask_owner', input: { question: 'Sug‘urta bormi?', cited_message_refs: ['#1'] } }] };
    };
    const first = await s.customer(T('19:30'), `${ASKS_PRICE} Sug‘urta ham bormi?`, both);
    expect(await s.presses('send', first.draftId!, s.boss, T('22:10'))).toMatchObject({ ok: true });
    const before = await s.outbox(first.draftId!);
    expect(before.map((r) => r.answersTgMessageId)).toEqual([first.anchor, first.anchor]);
    const later = await s.customer(T('23:10'), 'Mayli, kutaman', quiet());
    const after = await s.outbox(first.draftId!);
    expect(after.map((r) => r.answersTgMessageId)).toEqual([later.anchor, first.anchor]);
    await s.passes(T('08:45', 1), { coarse: 60 });
    // The price once, and one sentence about the question — never two of either.
    expect(s.sent.filter((m) => /\$/.test(m.body))).toHaveLength(1);
    expect(s.sent.filter((m) => !/\$/.test(m.body))).toHaveLength(1);
  }, 180_000);
});

describe('a question put to a person in between', () => {
  it('the price waits on through it: «so‘rab beraman» goes, «kutaman» comes, and the ✅ sends the price', async () => {
    await s.begin(T('10:00'), { tariff: false });
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    const asks = await s.customer(T('10:03'), 'Sug‘urta ham qilasizlarmi?', s.model([[ask('Sug‘urta bormi?', '#2'), silent()]]));
    expect(asks.out).toMatchObject({ outcome: 'no_reply' });
    await s.passes(T('10:06'));
    expect(s.sent).toHaveLength(1);
    await s.customer(T('10:07'), 'Xo‘p, kutaman', quiet());
    expect(await s.presses('send', first.draftId!, s.boss, T('10:11'))).toMatchObject({ ok: true });
    await s.passes(T('10:20'));
    expect(s.sent.map((m) => /\$/.test(m.body))).toEqual([false, true]);
  }, 120_000);

  it('a colleague typing his own words meanwhile: they go with his ✅, not «mijoz yana yozdi»', async () => {
    await s.begin(T('10:00'), { tariff: false });
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    expect(await s.presses('edit', first.draftId!, s.boss, plus(T('10:00'), 40 * SEC))).toMatchObject({ ok: true });
    const wait = await s.customer(T('10:01'), 'Xo‘p, kutaman', quiet());
    // He is writing them, so the AI is told of no reply of its own.
    expect(s.request()).not.toContain(TOLD);
    expect((await s.draft(first.draftId!)).anchorTgMessageId).toBe(wait.anchor);
    expect(await s.rewrites(first.draftId!, 'Yo‘lkira 1 100 $ bo‘ladi, bugun yuklaymiz', s.boss, T('10:03'))).toMatchObject({ ok: true });
    expect(await s.presses('send', first.draftId!, s.boss, T('10:04'))).toMatchObject({ ok: true });
    await s.passes(T('10:10'));
    expect(s.sent.map((m) => m.body)).toEqual(['Yo‘lkira 1 100 $ bo‘ladi, bugun yuklaymiz']);
  }, 120_000);
});

describe('while the newest line is still being read', () => {
  it('his ✅ changes nothing and says how long; the countdown runs on, and the next ✅ sends it', async () => {
    await s.begin(T('10:00'));
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    const due = (await s.verdict(first.draftId!))!.dueAt!;
    const line = await s.says(T('10:01'), 'Xo‘p, kutaman');
    expect(await s.presses('send', first.draftId!, s.boss, plus(T('10:01'), 20 * SEC))).toMatchObject({ ok: false, code: 'being_read' });
    expect((await s.draft(first.draftId!)).status).toBe('pending');
    expect(await s.verdict(first.draftId!)).toMatchObject({ state: 'waiting', dueAt: due });

    expect(await s.runs(line, plus(T('10:01'), 30 * SEC), quiet())).toMatchObject({ outcome: 'no_reply' });
    expect(await s.presses('send', first.draftId!, s.boss, plus(T('10:01'), 45 * SEC))).toMatchObject({ ok: true });
    await s.passes(T('10:10'));
    expect(s.sent).toHaveLength(1);
  }, 120_000);

  it('the machine’s own press waits too: nothing rings, nothing is retired, and the next sweep sends it', async () => {
    await s.begin(T('10:00'));
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    const due = (await s.verdict(first.draftId!))!.dueAt!;
    // The line lands seconds before the two minutes are up, and its run is slow.
    const line = await s.says(plus(due, -5 * SEC), 'Xo‘p, kutaman');
    await s.passes(plus(due, 2 * MIN));
    expect(s.sent).toHaveLength(0);
    expect((await s.draft(first.draftId!)).status).toBe('pending');
    expect(await s.verdict(first.draftId!)).toMatchObject({ state: 'waiting', dueAt: due });
    expect(rang()).toHaveLength(1);

    await s.runs(line, plus(due, 130 * SEC), quiet());
    await s.passes(plus(due, 5 * MIN));
    expect(s.sent).toHaveLength(1);
    expect(rang()).toHaveLength(1);
  }, 120_000);

  it('…and when the run answers the line instead, the older reply never goes beside the new one', async () => {
    await s.begin(T('10:00'));
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    const due = (await s.verdict(first.draftId!))!.dueAt!;
    const line = await s.says(plus(due, -5 * SEC), 'Omboringiz qayerda joylashgan?');
    await s.passes(plus(due, 1 * MIN));
    await s.runs(line, plus(due, 70 * SEC), says('Yukingizni qaysi shahardan olamiz?'));
    await s.passes(T('10:20'));
    expect((await s.draft(first.draftId!)).status).toBe('superseded');
    expect(s.sent.map((m) => m.body)).toEqual(['Yukingizni qaysi shahardan olamiz?']);
  }, 120_000);

  it('nobody reads it within five minutes: the ✅ is refused as it always was', async () => {
    await s.begin(T('10:00'), { tariff: false });
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    await s.says(T('10:01'), 'Omboringiz qayerda joylashgan?');
    expect(await s.presses('send', first.draftId!, s.boss, plus(T('10:05'), 50 * SEC))).toMatchObject({ ok: false, code: 'being_read' });
    expect(await s.presses('send', first.draftId!, s.boss, plus(T('10:06'), 5 * SEC))).toMatchObject({ ok: false, code: 'superseded' });
    expect((await s.draft(first.draftId!)).status).toBe('superseded');
  }, 120_000);

  it('a line that came while the AI was thinking was not read: the reply is not carried over it', async () => {
    await s.begin(T('10:00'), { tariff: false });
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    let unread = 0n;
    const second = await s.customer(
      T('10:01'),
      'Xo‘p, kutaman',
      s.model(async () => {
        unread = await s.says(s.now, 'Aytgancha 5 emas, 8 kub ekan');
        return [silent()];
      }),
    );
    expect((await s.draft(first.draftId!)).anchorTgMessageId).toBe(second.anchor);
    expect(await s.presses('send', first.draftId!, s.boss, T('10:03'))).toMatchObject({ ok: false, code: 'being_read' });
    const third = await s.runs(unread, plus(T('10:03'), 30 * SEC), says('8 kub bo‘lsa, og‘irligi qancha?'));
    expect(third).toMatchObject({ outcome: 'draft' });
    expect((await s.draft(first.draftId!)).status).toBe('superseded');
  }, 120_000);
});

describe('the press and the run at the same moment', () => {
  it('a talk reply whose customer wrote on while it was being written: no bell, and it goes once that line is read', async () => {
    await s.begin(T('10:00'));
    let next = 0n;
    const first = await s.customer(
      T('10:00'),
      'Assalomu alaykum, ombor qachon ishlaydi?',
      s.model(async () => {
        next = await s.says(s.now, 'Xo‘p, kutaman');
        return [compose('Yukingizni qaysi shahardan olamiz?')];
      }),
    );
    expect(first.out).toMatchObject({ outcome: 'draft' });
    expect((await s.draft(first.draftId!)).status).toBe('pending');
    // Its card was written without a sound, because it was going at once — and it still is.
    expect(rang()).toHaveLength(0);
    await s.runs(next, plus(T('10:00'), 30 * SEC), quiet());
    await s.passes(T('10:05'));
    expect(s.sent.map((m) => m.body)).toEqual(['Yukingizni qaysi shahardan olamiz?']);
    expect(rang()).toHaveLength(0);
  }, 120_000);

  it('a ✅ in the middle of the reading run waits for it; one over a line whose run gave up does not', async () => {
    await s.begin(T('10:00'), { tariff: false });
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    let pressed: unknown = null;
    await s.customer(
      T('10:01'),
      'Xo‘p, kutaman',
      s.model(async () => {
        pressed = await s.presses('send', first.draftId!, s.boss, s.now);
        return [silent()];
      }),
    );
    expect(pressed).toMatchObject({ ok: false, code: 'being_read' });
    expect(await s.presses('send', first.draftId!, s.boss, plus(T('10:01'), 40 * SEC))).toMatchObject({ ok: true });

    // The run that stood down for his ✏️ reads the line no further: his ✅ is told what comes, as before.
    await s.begin(T('10:00'), { tariff: false });
    const second = await s.customer(T('10:00'), ASKS_PRICE, prices());
    expect(await s.presses('edit', second.draftId!, s.boss, plus(T('10:00'), 40 * SEC))).toMatchObject({ ok: true });
    const stood = await s.customer(T('10:01'), 'Omboringiz qayerda joylashgan?', says('Yukingizni qaysi shahardan olamiz?'));
    expect(stood.out).toMatchObject({ outcome: 'stood_down', reason: 'editing' });
    expect(await s.presses('send', second.draftId!, s.boss, plus(T('10:01'), 40 * SEC))).toMatchObject({ ok: false, code: 'superseded' });
  }, 120_000);

  it('the run reads the line between the press’s own two looks: the reply is not thrown away', async () => {
    await s.begin(T('10:00'));
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    const due = (await s.verdict(first.draftId!))!.dueAt!;
    const line = await s.says(plus(due, -5 * SEC), 'Xo‘p, kutaman');
    during.guard = async () => void (await s.runs(line, s.now, quiet()));
    await s.passes(plus(due, 70 * SEC));
    expect(during.guard).toBeNull();
    expect((await s.draft(first.draftId!)).status).not.toBe('superseded');
    await s.passes(plus(due, 5 * MIN));
    expect(s.sent).toHaveLength(1);
    expect(rang()).toHaveLength(1);
  }, 120_000);

  it('…and between the last look and the approval: it is queued on the line it now answers up to', async () => {
    await s.begin(T('10:00'), { tariff: false });
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    let line = 0n;
    during.window = async () => {
      line = await s.says(s.now, 'Xo‘p, kutaman');
      await s.runs(line, s.now, quiet());
    };
    expect(await s.presses('send', first.draftId!, s.boss, T('10:05'))).toMatchObject({ ok: true });
    expect((await s.outbox(first.draftId!))[0]!.answersTgMessageId).toBe(line);
    await s.passes(T('10:10'));
    expect(s.sent).toHaveLength(1);
  }, 120_000);
});

describe('what still ends the reply', () => {
  it('a colleague’s own line: a reply he already answered over does not come back in the morning', async () => {
    await s.begin(T('19:30'), { tariff: false });
    const first = await s.customer(T('19:30'), ASKS_PRICE, prices());
    expect(await s.presses('send', first.draftId!, s.boss, T('22:10'))).toMatchObject({ ok: true });
    await s.byHand('Narxini ertaga o‘zim aytaman', T('22:30'));
    // Hours past the colleague's line the AI reads the chat again (`human_pause_min`).
    const second = await s.customer(T('07:30', 1), 'Mayli, kutaman', quiet());
    expect(second.out).toMatchObject({ outcome: 'no_reply' });
    expect((await s.outbox(first.draftId!))[0]!.answersTgMessageId).toBe(first.anchor);
    await s.passes(T('08:45', 1), { coarse: 60 });
    expect(s.sent).toHaveLength(0);
  }, 180_000);

  it('a newer reply of the AI’s own: the older one it overtook is not brought back over it', async () => {
    await s.begin(T('19:30'), { tariff: false });
    const first = await s.customer(T('19:30'), ASKS_PRICE, prices());
    expect(await s.presses('send', first.draftId!, s.boss, T('22:10'))).toMatchObject({ ok: true });
    await s.customer(T('23:00'), 'Omboringiz qayerda joylashgan?', says('Yukingizni qaysi shahardan olamiz?'));
    await s.passes(T('23:05'));
    expect(s.sent).toHaveLength(1);
    await s.customer(T('23:10'), 'Mayli, kutaman', quiet());
    expect((await s.outbox(first.draftId!))[0]!.answersTgMessageId).toBe(first.anchor);
    await s.passes(T('08:45', 1), { coarse: 60 });
    expect(s.sent.map((m) => m.body)).toEqual(['Yukingizni qaysi shahardan olamiz?']);
  }, 180_000);

  it('the question itself corrected — before «kutaman» or after it — is a changed question', async () => {
    await s.begin(T('10:00'), { tariff: false });
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    await s.edits(first.anchor, ASKS_PRICE.replace('5 kub', '8 kub'), plus(T('10:00'), 40 * SEC));
    await s.customer(T('10:01'), 'Xo‘p, kutaman', quiet());
    expect((await s.draft(first.draftId!)).anchorTgMessageId).toBe(first.anchor);
    expect(await s.presses('send', first.draftId!, s.boss, T('10:11'))).toMatchObject({ ok: false, code: 'superseded' });

    await s.begin(T('10:00'), { tariff: false });
    const again = await s.customer(T('10:00'), ASKS_PRICE, prices());
    const wait = await s.customer(T('10:01'), 'Xo‘p, kutaman', quiet());
    expect((await s.draft(again.draftId!)).anchorTgMessageId).toBe(wait.anchor);
    await s.edits(again.anchor, ASKS_PRICE.replace('5 kub', '8 kub'), T('10:05'));
    expect(await s.presses('send', again.draftId!, s.boss, T('10:11'))).toMatchObject({ ok: false, code: 'superseded' });
    await s.passes(T('10:20'));
    expect(s.sent).toHaveLength(0);
  }, 120_000);

  it('the question taken back, or corrected, ends a reply already on its way; «kutaman» taken back, or mended, ends nothing', async () => {
    const held = async () => {
      await s.begin(T('19:30'), { tariff: false });
      const first = await s.customer(T('19:30'), ASKS_PRICE, prices());
      expect(await s.presses('send', first.draftId!, s.boss, T('22:10'))).toMatchObject({ ok: true });
      return { first, wait: await s.customer(T('23:10'), 'Mayli, kutaman', quiet()) };
    };
    // Taken back before «kutaman»: nothing to carry on.
    await s.begin(T('10:00'), { tariff: false });
    const early = await s.customer(T('10:00'), ASKS_PRICE, prices());
    await s.takesBack(early.anchor, plus(T('10:00'), 40 * SEC));
    await s.customer(T('10:01'), 'Mayli, kutaman', quiet());
    expect((await s.draft(early.draftId!)).anchorTgMessageId).toBe(early.anchor);

    const gone = await held();
    await s.takesBack(gone.first.anchor, T('23:20'));
    await s.passes(T('08:45', 1), { coarse: 60 });
    expect(s.sent).toHaveLength(0);
    expect((await s.outbox(gone.first.draftId!))[0]).toMatchObject({ status: 'cancelled', lastError: 'anchor_gone' });

    // …and the question CORRECTED while the reply is on its way: its price is for a cargo he no longer asks about.
    const changed = await held();
    await s.edits(changed.first.anchor, ASKS_PRICE.replace('5 kub', '8 kub'), T('23:20'));
    await s.passes(T('08:45', 1), { coarse: 60 });
    expect(s.sent).toHaveLength(0);
    expect((await s.outbox(changed.first.draftId!))[0]).toMatchObject({ status: 'cancelled', lastError: 'anchor_edited' });

    const kept = await held();
    await s.takesBack(kept.wait.anchor, T('23:20'));
    await s.passes(T('08:45', 1), { coarse: 60 });
    expect(s.sent).toHaveLength(1);

    const mended = await held();
    await s.edits(mended.wait.anchor, 'Mayli, kutaman!', T('23:20'));
    // The listener asks an edited newest line again; its run finds nothing in it either.
    await s.runs(mended.wait.anchor, plus(T('23:20'), 12 * SEC), quiet(), 100);
    await s.passes(T('08:45', 1), { coarse: 60 });
    expect(s.sent).toHaveLength(1);
  }, 240_000);
});

describe('the AI knows a reply of its own has not gone', () => {
  it('its words, and that silence leaves it standing — in the chat’s own part of the request, only while it waits', async () => {
    await s.begin(T('10:00'), { tariff: false });
    const first = await s.customer(T('10:00'), ASKS_PRICE, prices());
    expect(s.request()).not.toContain(TOLD);
    const words = (await s.draft(first.draftId!)).proposedBody!;

    await s.customer(T('10:01'), 'Xo‘p, kutaman', quiet());
    expect(s.request()).toContain(TOLD);
    expect(s.request()).toContain(words.slice(0, 60));
    // Never in the head: it is shared by every chat and cached.
    expect(JSON.stringify(s.seen.at(-1)!.system)).not.toContain(TOLD);

    // Read again over the line it has moved onto, and gone the moment it is sent.
    await s.customer(T('10:03'), 'Mayli', quiet());
    expect(await s.presses('send', first.draftId!, s.boss, T('10:11'))).toMatchObject({ ok: true });
    await s.passes(T('10:15'));
    expect(s.sent).toHaveLength(1);
    await s.customer(T('10:16'), 'Tushundim, o‘ylab ko‘raman', quiet());
    expect(s.request()).not.toContain(TOLD);
  }, 120_000);
});
