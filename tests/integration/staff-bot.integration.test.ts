import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  clients,
  issueApprovals,
  tasks,
  telegramLinks,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { createTask } from '@/modules/platform/tasks/service';
import {
  buttonsFor,
  completeTaskFromBot,
  linkStaffChat,
  mintTelegramLinkCode,
  noteStaffEntry,
  parseCallback,
  staffByPhone,
  staffForChat,
  staffPhonesMatch,
  takeStaffEntry,
} from '@/modules/platform/telegram/staff-bot';
import { botHarness, tg } from '../fixtures/bot-harness';

/**
 * The staff bot's decisions (round 35). The grammy handlers cannot run
 * without a live Telegram, so — the tg-import split — everything the bot
 * DECIDES is exercised here through the same functions the buttons call.
 */

const STAMP = String(Date.now()).slice(-7);
let actorId: string;

/**
 * A COUNTER, not the clock — #598's rule, and this file is its fifth victim.
 *
 * The phone used to be `Date.now() + random(0..999)` sliced to seven digits.
 * The file runs end to end in ~130 ms, so `Date.now()` barely moves and the
 * whole of the uniqueness rests on that random offset: mint eight employees
 * and two of them collide often enough that CI eventually catches it, which
 * is what happened here — `duplicate key value violates users_phone_unique`
 * on a run that changed nothing in this file.
 *
 * The clock may only make an id unique across RUNS; within a run it has to be
 * a counter.
 */
let staffSeq = 0;

/** A fresh employee with a unique phone, linked (or not) to a unique chat. */
async function mintStaff(opts: { active?: boolean } = {}) {
  // padStart before slice: a STAMP with a leading zero would lose it through
  // Number() and hand back a SHORTER phone, which is unique but not the shape
  // the rest of the app matches on (the last nine digits, everywhere).
  const phone = `+99893${String(Number(STAMP) + (staffSeq += 1)).padStart(7, '0').slice(-7)}`;
  const [user] = await db
    .insert(users)
    .values({
      phone,
      fullName: `Bot xodim ${STAMP}`,
      passwordHash: 'x',
      active: opts.active ?? true,
    })
    .returning();
  // Minted a LOGIN, so the phone is there (`users_login_phone_check`, 0120).
  return { ...user!, phone };
}

beforeAll(async () => {
  actorId = (await db.select().from(users).limit(1))[0]!.id;
});

afterAll(async () => {
  await pgClient.end();
});

describe('who is behind a chat', () => {
  it('matches a Telegram-shared phone against the employee list, formats and all', async () => {
    const person = await mintStaff();
    // The contact arrives without the plus and sometimes without the country
    // code — the login phone still has to match.
    expect((await staffByPhone(person.phone.replace('+', '')))?.id).toBe(person.id);
    expect((await staffByPhone(person.phone.slice(-9)))?.id).toBe(person.id);

    // Someone who left the company is not staff, whatever their phone says.
    const gone = await mintStaff({ active: false });
    expect(await staffByPhone(gone.phone)).toBeNull();

    expect(staffPhonesMatch('+998 90 175-78-00', '901757800')).toBe(true);
    expect(staffPhonesMatch('12345', '12345')).toBe(false);
  });

  it('links a chat, resolves it back, and refuses a chat another colleague holds', async () => {
    const a = await mintStaff();
    const b = await mintStaff();
    const chat = BigInt(Date.now()) * 100n + 1n;

    expect(await linkStaffChat(a.id, chat)).toEqual({ outcome: 'linked', previousChatId: null });
    expect((await staffForChat(chat))?.id).toBe(a.id);

    // Two people cannot share one Telegram.
    expect((await linkStaffChat(b.id, chat)).outcome).toBe('chat_taken');

    // Re-linking your OWN account to a new phone just moves the row — and the
    // move NAMES the chat it left, because that phone still shows a staff
    // keyboard whose buttons now answer nothing and somebody has to say so.
    const newChat = chat + 1n;
    expect(await linkStaffChat(a.id, newChat)).toEqual({
      outcome: 'linked',
      previousChatId: chat,
    });
    expect((await staffForChat(newChat))?.id).toBe(a.id);

    // Re-opening your own link from the chat that already holds it is a
    // re-link, never a refusal — the deep-link door now goes through this
    // function (round 100, 13A), and a naive «if (holder)» would have turned
    // every second tap on one's own code into «chat_taken». And it names NO
    // previous chat, or the person would be told their own phone had lost it.
    expect(await linkStaffChat(a.id, newChat)).toEqual({
      outcome: 'linked',
      previousChatId: null,
    });
  });

  it('a re-connect keeps the person reachable until the NEW chat takes over', async () => {
    // The blocker this round exists for: minting a code used to flip the row
    // to 'pending', and every reader demands 'linked' — so from the press
    // until the person opened Telegram they were not a staff chat at all,
    // their queued notifications were settled terminally `muted`, and nothing
    // on any screen would have said so. Abandon the press and you were off
    // Telegram for ever.
    const a = await mintStaff();
    const chat = BigInt(Date.now()) * 100n + 21n;
    await linkStaffChat(a.id, chat);

    const code = await mintTelegramLinkCode(a.id);
    expect(code).toBeTruthy();
    // Still reachable, on the OLD chat, with the code outstanding.
    expect((await staffForChat(chat))?.id).toBe(a.id);

    // And the code redeems: /start looks it up by link_code and refuses only
    // a revoked row, so a code on a LIVE link is what moves the chat.
    const row = await db.query.telegramLinks.findFirst({
      where: eq(telegramLinks.userId, a.id),
    });
    expect(row?.linkCode).toBe(code);
    expect(row?.status).toBe('linked');

    const newChat = chat + 1n;
    const moved = await linkStaffChat(a.id, newChat, 'link_code');
    expect(moved).toEqual({ outcome: 'linked', previousChatId: chat });
    expect((await staffForChat(newChat))?.id).toBe(a.id);
    expect(await staffForChat(chat)).toBeNull();
  });

  it('a FIRST connect still mints a pending row', async () => {
    const a = await mintStaff();
    await mintTelegramLinkCode(a.id);
    const row = await db.query.telegramLinks.findFirst({
      where: eq(telegramLinks.userId, a.id),
    });
    expect(row?.status).toBe('pending');
  });

  it('the «Hodim» intent is one-shot — a customer contact never staff-links', async () => {
    const chat = BigInt(Date.now()) * 100n + 7n;
    expect(takeStaffEntry(chat)).toBe(false);
    noteStaffEntry(chat);
    expect(takeStaffEntry(chat)).toBe(true);
    expect(takeStaffEntry(chat)).toBe(false);
  });
});

describe('callback data', () => {
  it('round-trips the three shapes and refuses junk', () => {
    expect(parseCallback('e:s')).toEqual({ kind: 'entry', who: 'staff' });
    expect(parseCallback('e:c')).toEqual({ kind: 'entry', who: 'client' });
    const id = '01234567-89ab-cdef-0123-456789abcdef';
    expect(parseCallback(`t:${id}`)).toEqual({ kind: 'task_done', taskId: id });
    expect(parseCallback(`a:1:${id}`)).toEqual({
      kind: 'approval',
      approvalId: id,
      verdict: 'approved',
    });
    expect(parseCallback(`a:0:${id}`)).toEqual({
      kind: 'approval',
      approvalId: id,
      verdict: 'refused',
    });
    expect(parseCallback('nonsense')).toBeNull();
    expect(parseCallback('t:short')).toBeNull();
  });

  it('a task lands with its buttons, the rest with none — a permission request included, since nobody is asked any more', () => {
    const id = '01234567-89ab-cdef-0123-456789abcdef';
    // DELIBERATE EDIT (the topshiriq round, review telegram-mechanics-22):
    // this pinned the single «✅ Bajarildi». A payload with no origin — every
    // row queued before the round — reads as a HAND task and now carries his
    // 4a's four buttons; ✅ keeps its byte-identical `t:` so old messages
    // still parse. The per-origin shapes are pinned in topshiriq-buttons.test.ts.
    expect(buttonsFor('TaskAssigned', { taskId: id, text: 'x' })).toEqual([
      [
        { text: '👀 Qabul qildim', callback_data: `tk:${id}` },
        { text: '✅ Bajarildi', callback_data: `t:${id}` },
      ],
      [
        { text: '⏰ Muddatni surish', callback_data: `tw:${id}` },
        { text: '💬 Savol', callback_data: `tq:${id}` },
      ],
    ]);
    // The counter's «✅ Ruxsat / ⛔ Yo‘q» (docs/YUK-BERISH.md §6): retired with
    // the ban, so nothing may ever draw them again.
    expect(buttonsFor('DebtApprovalRequested', { approvalId: id })).toBeNull();
    expect(buttonsFor('TaskAssigned', { text: 'no id' })).toBeNull();
    expect(buttonsFor('ReceiptConfirmed', { receiptId: id })).toBeNull();
  });
});

describe('closing a task from the button', () => {
  it('the assignee closes with a result; strangers and re-presses are refused', async () => {
    const assignee = await mintStaff();
    const chat = BigInt(Date.now()) * 100n + 21n;
    await linkStaffChat(assignee.id, chat);

    const task = await createTask(
      {
        title: `Bot vazifa ${STAMP}`,
        assigneeId: assignee.id,
        typeId: null,
        entityType: null,
        entityId: null,
        priority: 2,
        repeatUnit: null,
        repeatEvery: 1,
      },
      { actorId },
      { origin: 'hand' },
    );

    expect(await completeTaskFromBot(chat, task.id, 'qilindi')).toBe('done');
    const after = await db.query.tasks.findFirst({ where: eq(tasks.id, task.id) });
    expect(after!.status).toBe('done');
    expect(after!.result).toBe('qilindi');
    expect(after!.doneBy).toBe(assignee.id);

    expect(await completeTaskFromBot(chat, task.id, 'yana')).toBe('already_closed');

    // Somebody ELSE's task: the chat's identity is honest, so the service's
    // own rule refuses it.
    const other = await createTask(
      {
        title: `Begona ${STAMP}`,
        assigneeId: actorId,
        typeId: null,
        entityType: null,
        entityId: null,
        priority: 2,
        repeatUnit: null,
        repeatEvery: 1,
      },
      { actorId },
      { origin: 'hand' },
    );
    expect(await completeTaskFromBot(chat, other.id, 'x')).toBe('not_yours');

    // An unlinked chat is nobody.
    expect(await completeTaskFromBot(chat + 999n, other.id, 'x')).toBe('not_linked');
  });
});

/**
 * The permission to hand cargo to a debtor left with the ban it opened (the
 * owner, 2026-12-22, 1b), but its messages are still in people's chats with
 * live buttons on them. A press on one is answered in words, by the handler
 * chain the server runs, and decides nothing.
 */
describe('an old «Ruxsat / Yo‘q» button', () => {
  it('says nobody is asked any more, takes the buttons away and leaves the old request as it was', async () => {
    const wh = (await db.select().from(warehouses).limit(1))[0]!;
    const [client] = await db
      .insert(clients)
      .values({ clientCode: `BA${STAMP}`, name: 'Bot approval client' })
      .returning();
    const [approval] = await db
      .insert(issueApprovals)
      .values({ clientId: client!.id, warehouseId: wh.id, blockingDebtUsd: '100.00', requestedBy: actorId })
      .returning();
    const person = await mintStaff();
    const linked = 8_300_000_000 + Number(STAMP);
    await linkStaffChat(person.id, BigInt(linked));
    // …and the same from a chat that is nobody's staff any more: there is
    // nothing left to be refused, so the answer is the same sentence.
    const stranger = linked + 1;

    const h = botHarness();
    try {
      for (const [chat, data] of [
        [linked, `a:1:${approval!.id}`],
        [stranger, `a:0:${approval!.id}`],
      ] as const) {
        const mark = h.mark();
        await h.handle(
          tg.callback(chat, 33, data, {
            text: '🔐 So‘rov: qarzdorga yuk berish\nMijoz: GS301 (Aziz <3>)',
            markup: {
              inline_keyboard: [
                [
                  { text: '✅ Ruxsat', callback_data: `a:1:${approval!.id}` },
                  { text: '⛔ Yo‘q', callback_data: `a:0:${approval!.id}` },
                ],
                [{ text: '↗️ Ochish', url: 'https://gsr.test/approvals' }],
              ],
            },
          }),
        );
        const answers = h.since(mark).api.filter((call) => call.method === 'answerCallbackQuery');
        expect(answers).toHaveLength(1);
        expect(answers[0]!.payload.text).toBe('Endi ruxsat kerak emas — yuk ruxsatsiz beriladi');
        // The message is rewritten off the handler's path — wait for it.
        const edits = () => h.since(mark).sent.filter((call) => call.method === 'editMessageText');
        await vi.waitFor(() => expect(edits()).toHaveLength(1), { timeout: 5_000 });
        const body = edits()[0]!.body;
        expect(body).toMatchObject({ chat_id: chat, message_id: 33 });
        expect(body.text).toBe(
          '<b>🔐 So‘rov: qarzdorga yuk berish</b>\nMijoz: GS301 (Aziz &lt;3&gt;)\n\n' +
            'ℹ️ Endi ruxsat kerak emas — yuk ruxsatsiz beriladi',
        );
        // An edit that names no keyboard takes the old one off — the link
        // too: the page it opened is gone.
        expect(body.reply_markup).toBeUndefined();
      }
    } finally {
      h.restore();
    }

    const after = await db.query.issueApprovals.findFirst({ where: eq(issueApprovals.id, approval!.id) });
    expect(after).toMatchObject({ status: 'pending', decidedBy: null });
    await db.delete(issueApprovals).where(eq(issueApprovals.id, approval!.id));
  });
});
