import 'dotenv/config';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  notifications,
  tasks,
  telegramLinks,
  users,
} from '@/modules/platform/db/schema';
import { closeTaskMessage, settleRetiredApproval } from '@/modules/platform/telegram/staff-bot';
import { createTask, reassignTask } from '@/modules/platform/tasks/service';
import { composeMyDay } from '@/modules/platform/tasks/digest';
import { __setTelegramTransport } from '@/modules/platform/telegram/send';

/**
 * The staff messages that CHANGE after they are sent (round C): a closed task
 * rewrites the message its «✅» sat on, and an old permission request — the
 * counter's ban is gone since 2026-12-22 — stops asking when somebody presses
 * it. The transport is a recorder; the database is real, because «which
 * tasks» is a query.
 */

const APP = 'https://test.gsrwms.uz';
const STAMP = String(Date.now()).slice(-7);
let seq = 0;

interface Call {
  method: string;
  body: Record<string, unknown>;
}
let calls: Call[] = [];

const people: string[] = [];
const taskIds: string[] = [];

const savedEnv = { token: process.env.TELEGRAM_BOT_TOKEN, app: process.env.APP_URL };

async function mintStaff(opts: { chat?: number } = {}): Promise<{ id: string; name: string }> {
  seq += 1;
  const name = `Tahrir xodim ${STAMP}-${seq}`;
  const [user] = await db
    .insert(users)
    .values({
      phone: `+99896${String(Number(STAMP) + seq).padStart(7, '0').slice(-7)}`,
      fullName: name,
      passwordHash: 'x',
      locale: 'uz',
      active: true,
    })
    .returning({ id: users.id });
  people.push(user!.id);
  if (opts.chat) {
    await db
      .insert(telegramLinks)
      .values({ userId: user!.id, telegramChatId: BigInt(opts.chat), status: 'linked', linkedAt: new Date() });
  }
  return { id: user!.id, name };
}

const edits = () => calls.filter((c) => c.method === 'editMessageText');

beforeEach(() => {
  calls = [];
  process.env.TELEGRAM_BOT_TOKEN = 'TEST:TOKEN';
  process.env.APP_URL = APP;
  __setTelegramTransport(async (url, init) => {
    calls.push({
      method: url.slice(url.lastIndexOf('/') + 1),
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
  });
});

afterEach(() => {
  __setTelegramTransport(null);
});

afterAll(async () => {
  if (people.length) {
    // Rows the services queued for these people (TaskAssigned and friends).
    await db.delete(notifications).where(inArray(notifications.userId, people));
  }
  if (taskIds.length) await db.delete(tasks).where(inArray(tasks.id, taskIds));
  if (people.length) {
    await db.delete(telegramLinks).where(inArray(telegramLinks.userId, people));
    // Audited actors cannot be deleted (audit_log FK) — they leave the
    // company instead, which also takes them off every recipient list.
    await db.update(users).set({ active: false }).where(inArray(users.id, people));
  }
  if (savedEnv.token === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
  else process.env.TELEGRAM_BOT_TOKEN = savedEnv.token;
  if (savedEnv.app === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = savedEnv.app;
  await pgClient.end();
});

describe('a permission request pressed after the ban was taken away (docs/YUK-BERISH.md §6)', () => {
  it('keeps its own words, says nobody is asked any more, and has no buttons left', async () => {
    await settleRetiredApproval(903n, {
      messageId: 33,
      text: '🔐 So‘rov: qarzdorga yuk berish\nMijoz: GS301 (Aziz <3>)',
    });
    const [edit] = edits();
    expect(edit!.body).toMatchObject({ chat_id: 903, message_id: 33, parse_mode: 'HTML' });
    expect(String(edit!.body.text)).toBe(
      '<b>🔐 So‘rov: qarzdorga yuk berish</b>\nMijoz: GS301 (Aziz &lt;3&gt;)\n\n' +
        'ℹ️ Endi ruxsat kerak emas — yuk ruxsatsiz beriladi',
    );
    // No keyboard named = the old one goes, «↗️ Ochish» with it: /approvals is gone.
    expect(edit!.body.reply_markup).toBeUndefined();
  });
});

describe('a closed task rewrites the message its «✅» sat on', () => {
  const TASK = '11111111-2222-4333-8444-555555555555';

  it('a task\'s own message becomes its record — typed text stays escaped, the link stays', async () => {
    await closeTaskMessage(
      904n,
      {
        taskId: TASK,
        pressed: {
          messageId: 44,
          kind: 'single',
          text: '🆕 Yangi vazifa: <a href="https://evil.example">bos</a>\n📅 30.09',
          markup: {
            inline_keyboard: [
              [{ text: '✅ Bajarildi', callback_data: `t:${TASK}` }],
              [{ text: '↗️ Ochish', url: `${APP}/bugun` }],
            ],
          },
        },
      },
      'qildim <b>tayyor</b>',
      'done',
    );
    const [edit] = edits();
    expect(edit!.body).toMatchObject({ chat_id: 904, message_id: 44, parse_mode: 'HTML' });
    expect(String(edit!.body.text)).toBe(
      '<b>🆕 Yangi vazifa: &lt;a href="https://evil.example"&gt;bos&lt;/a&gt;</b>\n📅 30.09' +
        '\n\n✅ Yopildi — qildim &lt;b&gt;tayyor&lt;/b&gt;',
    );
    expect(edit!.body.reply_markup).toEqual({ inline_keyboard: [[{ text: '↗️ Ochish', url: `${APP}/bugun` }]] });
  });

  it('a list keeps its text and loses that task\'s row — and every row whose task closed or moved since the press (review tasks-3)', async () => {
    const chat = Number(`95${STAMP}`);
    const me = await mintStaff({ chat });
    const someoneElse = await mintStaff();
    const mint = async (over: Partial<typeof tasks.$inferInsert> = {}) => {
      const [row] = await db
        .insert(tasks)
        .values({ title: `Ro'yxat ${STAMP}`, assigneeId: me.id, createdBy: someoneElse.id, origin: 'hand', ...over })
        .returning({ id: tasks.id });
      taskIds.push(row!.id);
      return row!.id;
    };
    const pressedTask = await mint();
    const other = await mint();
    // In the minutes the result was being typed: one closed on the web, one handed on.
    const closedMeanwhile = await mint({ status: 'done', doneAt: new Date() });
    const movedAway = await mint({ assigneeId: someoneElse.id });
    await closeTaskMessage(
      BigInt(chat),
      {
        taskId: pressedTask,
        pressed: {
          messageId: 55,
          kind: 'list',
          text: '✅ Sizning vazifalaringiz',
          // The snapshot taken at the press — older than what stands now.
          markup: {
            inline_keyboard: [
              [{ text: '✅ A', callback_data: `tb:${pressedTask}` }],
              [{ text: '✅ Y', callback_data: `tb:${closedMeanwhile}` }],
              [{ text: '✅ B', callback_data: `tb:${other}` }],
              [{ text: '✅ M', callback_data: `tb:${movedAway}` }],
              [{ text: '↗️ Ochish', url: `${APP}/bugun` }],
            ],
          },
        },
      },
      '',
      'done',
    );
    expect(calls.map((c) => c.method)).toEqual(['editMessageReplyMarkup']);
    expect(calls[0]!.body).toEqual({
      chat_id: chat,
      message_id: 55,
      reply_markup: {
        inline_keyboard: [[{ text: '✅ B', callback_data: `tb:${other}` }], [{ text: '↗️ Ochish', url: `${APP}/bugun` }]],
      },
    });
  });

  it('a task\'s own message another door closed first is left as that door\'s retire wrote it (review tasks-3)', async () => {
    await closeTaskMessage(
      907n,
      {
        taskId: TASK,
        pressed: {
          messageId: 77,
          kind: 'single',
          text: '🆕 Yangi vazifa: X',
          markup: { inline_keyboard: [[{ text: '✅ Bajarildi', callback_data: `t:${TASK}` }]] },
        },
      },
      '',
      'already_closed',
    );
    // «✅ Yopildi» over a «🗑 Bekor qilindi» would be a lie.
    expect(calls).toHaveLength(0);
  });

  it('a press with no message to go back to (an old client) changes nothing', async () => {
    await closeTaskMessage(906n, { taskId: TASK, pressed: null }, 'x', 'done');
    expect(calls).toHaveLength(0);
  });
});

describe('the tasks behind the buttons', () => {
  it('a HANDED-ON task arrives with «✅ Bajarildi» too', async () => {
    const author = await mintStaff();
    const first = await mintStaff();
    const next = await mintStaff();
    const task = await createTask(
      {
        title: `Uzatiladigan ${STAMP}`,
        assigneeId: first.id,
        typeId: null,
        entityType: null,
        entityId: null,
        dueAt: '2027-01-01',
        priority: 2,
        repeatUnit: null,
        repeatEvery: 1,
      },
      { actorId: author.id },
      { origin: 'hand' },
    );
    taskIds.push(task.id);
    await reassignTask(task.id, next.id, {
      actorId: first.id,
      ip: null,
      userAgent: null,
      actor: { id: first.id, permissions: new Set() },
    });
    const [row] = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, next.id), eq(notifications.type, 'TaskAssigned')));
    expect((row!.payload as { taskId?: string }).taskId).toBe(task.id);
    expect((row!.payload as { text: string }).text).toMatch(/📅 01\.01(\.2027)?\n/);
  });

  it('the day names overdue first, at most eight, with the ids its buttons close', async () => {
    const me = await mintStaff();
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const make = async (title: string, due: string) => {
      const t = await createTask(
        {
          title,
          assigneeId: me.id,
          typeId: null,
          entityType: null,
          entityId: null,
          dueAt: due,
          priority: 2,
          repeatUnit: null,
          repeatEvery: 1,
        },
        { actorId: me.id },
        { origin: 'hand' },
      );
      taskIds.push(t.id);
      return t.id;
    };
    const today: string[] = [];
    for (let i = 0; i < 7; i += 1) today.push(await make(`Bugun ${i}`, day(0)));
    const late = [await make('Kechikkan A', day(-2)), await make('Kechikkan B', day(-3))];

    const composed = (await composeMyDay(me.id))!;
    expect(composed.tasks).toHaveLength(8);
    // Latest overdue first, as the text lists them.
    expect(composed.tasks.slice(0, 2).map((t) => t.id)).toEqual(late);
    expect(composed.tasks.slice(2).every((t) => today.includes(t.id))).toBe(true);
    expect(composed.text).toContain('🔴 Kechikkan (2)');
    expect(composed.text).toMatch(/Kechikkan A ⚠️ \d{2}\.\d{2}/);
  });
});
