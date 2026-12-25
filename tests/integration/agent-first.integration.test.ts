import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { GrammyError, type Api } from 'grammy';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Stage 8, the part that writes first: whom it may never write to (P1) and the bot's Friday greeting (P3), against a
 * real database. The Fridays are 2031's, so no other file's day is touched; the list is drawn from every linked client
 * in the database, so each assertion is about this file's own chats.
 */
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => {}),
}));

import { db, pgClient } from '@/modules/platform/db/client';
import {
  agentCampaigns,
  agentConfig,
  agentContactStops,
  agentFirstPlans,
  auditLog,
  broadcastRecipients,
  broadcasts,
  clientTelegramLinks,
  clients,
  notifications,
  roles,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { enqueue } from '@/modules/platform/jobs/boss';
import { runBroadcast } from '@/modules/platform/broadcast/send';
import { audienceChats, audienceStopped, createBroadcast } from '@/modules/platform/broadcast/service';
import { clientLabels } from '@/modules/platform/telegram/client-labels';
import { greetingsStopped, liftStop, liveStops, stopPerson } from '@/modules/platform/clients/contact-stops';
import { __forgetAgentFirstReady, __pretendAgentFirstBehind, __restoreAgentConfig, readAgentConfig } from '@/modules/wms/agent/config';
import {
  approveFriday,
  fridayCampaign,
  greetingBroadcastId,
  greetingsPlannedOn,
  pauseFriday,
  runFriday,
  takeDayOff,
} from '@/modules/wms/agent/friday';
import { FRIDAY_DEFAULT_TEXTS } from '@/modules/wms/agent/friday-rules';
import { botHarness, tg, type BotHarness } from '../fixtures/bot-harness';

const BLOCKED = () =>
  new GrammyError('Call failed', { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 'sendMessage', {});

const S = String(Date.now()).slice(-7);
const chat = (n: number) => BigInt(`8${S}${n}`);
const JAN3 = '2031-01-03';
const JAN10 = '2031-01-10';
const FEB7 = '2031-02-07';
const FEB14 = '2031-02-14';
const DAYS = [JAN3, JAN10, FEB7, FEB14];
const at = (day: string, time: string) => new Date(`${day}T${time}:00+05:00`);

let snapshot: Awaited<ReturnType<typeof readAgentConfig>>;
let campaignsBefore: (typeof agentCampaigns.$inferSelect)[] = [];
let ownerId: string;
let sellerId: string;
const made: string[] = [];

async function person(name: string, role: string, tail: string) {
  const [u] = await db
    .insert(users)
    .values({ fullName: `${name} ${S}`, phone: `+99893${S.slice(-5)}${tail}`, passwordHash: 'x' })
    .returning({ id: users.id });
  const [r] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, role));
  await db.insert(userRoles).values({ userId: u!.id, roleId: r!.id });
  return u!.id;
}

async function client(n: number, locale: string | null, chats: bigint[]) {
  const [c] = await db.insert(clients).values({ clientCode: `FR${S}${n}`, name: `Juma mijoz ${S} ${n}`, locale }).returning();
  made.push(c!.id);
  for (const id of chats) await db.insert(clientTelegramLinks).values({ clientId: c!.id, telegramChatId: id, status: 'linked' });
  return c!.id;
}

/** This file's rows of a day: chat number → «status/reason». */
async function plan(day: string) {
  const rows = await db.select().from(agentFirstPlans).where(eq(agentFirstPlans.day, day));
  const own = new Map([1, 2, 3, 4, 5, 6].map((n) => [chat(n), n]));
  return Object.fromEntries(
    rows.filter((r) => own.has(r.tgUserId)).map((r) => [own.get(r.tgUserId)!, r.skipReason ? `${r.status}/${r.skipReason}` : r.status]),
  );
}

/** Every broadcast of the day, sent through a stand-in bot; answers this file's chats → what they were told. */
async function deliver(day: string, blockedChats: bigint[] = []) {
  const told = new Map<bigint, { text: string; markup: unknown }>();
  const api = {
    sendMessage: async (id: number, text: string, other?: { reply_markup?: unknown }) => {
      if (blockedChats.includes(BigInt(id))) throw BLOCKED();
      told.set(BigInt(id), { text, markup: other?.reply_markup });
      return {};
    },
  } as unknown as Api;
  const ids = await db
    .selectDistinct({ id: agentFirstPlans.broadcastId })
    .from(agentFirstPlans)
    .where(and(eq(agentFirstPlans.day, day), sql`${agentFirstPlans.broadcastId} IS NOT NULL`));
  for (const { id } of ids) await runBroadcast(id!, api);
  return told;
}

async function clearDays() {
  const rows = await db.select({ id: agentFirstPlans.broadcastId }).from(agentFirstPlans).where(inArray(agentFirstPlans.day, DAYS));
  const ids = [...new Set(rows.map((r) => r.id).filter((x): x is string => x !== null))];
  await db.delete(agentFirstPlans).where(inArray(agentFirstPlans.day, DAYS));
  if (ids.length > 0) {
    await db.delete(broadcastRecipients).where(inArray(broadcastRecipients.broadcastId, ids));
    await db.delete(broadcasts).where(inArray(broadcasts.id, ids));
  }
}

const clearStops = () => db.delete(agentContactStops).where(inArray(agentContactStops.tgUserId, [1, 2, 3, 4, 5, 6, 7, 8].map(chat)));

beforeAll(async () => {
  snapshot = await readAgentConfig();
  campaignsBefore = await db.select().from(agentCampaigns);
  await db.delete(agentFirstPlans).where(inArray(agentFirstPlans.campaignId, campaignsBefore.map((c) => c.id)));
  await db.delete(agentCampaigns);
  ownerId = await person('Juma egasi', 'super_admin', '01');
  sellerId = await person('Juma sotuvchi', 'sales_manager', '02');
  await db.update(agentConfig).set({ ownerUserId: ownerId }).where(eq(agentConfig.id, 1));
  await client(1, 'uz', [chat(1)]);
  await client(2, 'ru', [chat(2)]);
  await client(3, null, [chat(3)]);
  await client(4, 'uz', [chat(4)]);
  await client(5, 'en', [chat(5)]);
  // One person, two codes, one chat.
  await client(6, 'uz', [chat(6)]);
  await client(7, 'uz', [chat(6)]);
});

beforeEach(async () => {
  await clearDays();
  await clearStops();
  await db.delete(agentCampaigns);
  vi.mocked(enqueue).mockClear();
});

afterAll(async () => {
  await clearDays();
  await clearStops();
  await db.delete(agentCampaigns);
  if (campaignsBefore.length > 0) await db.insert(agentCampaigns).values(campaignsBefore);
  await db.delete(notifications).where(inArray(notifications.userId, [ownerId, sellerId]));
  await db.delete(clientTelegramLinks).where(inArray(clientTelegramLinks.clientId, made));
  await db.update(clients).set({ active: false }).where(inArray(clients.id, made));
  await __restoreAgentConfig(snapshot);
  await db.update(users).set({ active: false }).where(inArray(users.id, [ownerId, sellerId]));
  await pgClient.end();
});

const approve = () => approveFriday(FRIDAY_DEFAULT_TEXTS, { actorId: ownerId });

describe('whom we may not write to', () => {
  it('is remembered once, lifted by a person, and only a NEWER line brings it back', async () => {
    const first = at(JAN3, '10:00');
    expect(await stopPerson({ tgUserId: chat(1), scope: 'all', source: 'words', said: 'yozmang', clientId: made[0], at: first })).toBe(true);
    expect(await stopPerson({ tgUserId: chat(1), scope: 'all', source: 'words', said: 'yozmang', at: at(JAN3, '11:00') })).toBe(false);
    expect(await greetingsStopped(chat(1))).toBe(true);
    const shown = (await liveStops())!.rows.find((r) => r.tgUserId === String(chat(1)))!;
    expect(shown).toMatchObject({ scope: 'all', source: 'words', said: 'yozmang', code: `FR${S}1` });

    expect(await liftStop(chat(1), 'all', { actorId: ownerId }, at(JAN3, '12:00'))).toBe(true);
    expect(await liftStop(chat(1), 'all', { actorId: ownerId }, at(JAN3, '12:01'))).toBe(false);
    const audits = await db.select().from(auditLog).where(and(eq(auditLog.entityId, made[0]!), eq(auditLog.actorId, ownerId)));
    expect(audits.map((a) => a.before)).toContainEqual({ contactStop: 'all:words' });
    // The same old line read again by a retried run changes nothing; a new one does.
    expect(await stopPerson({ tgUserId: chat(1), scope: 'all', source: 'words', at: first })).toBe(false);
    expect(await greetingsStopped(chat(1))).toBe(false);
    expect(await stopPerson({ tgUserId: chat(1), scope: 'all', source: 'words', at: at(JAN3, '13:00') })).toBe(true);
  });

  it('a broadcast leaves out who said «yozmang» and counts them; 🔕 keeps only greetings away', async () => {
    const audience = { sectors: [], cargoKinds: [], locales: [], codes: made.slice(0, 2).map((_, i) => `FR${S}${i + 1}`) };
    await stopPerson({ tgUserId: chat(1), scope: 'all', source: 'words', at: new Date() });
    await stopPerson({ tgUserId: chat(2), scope: 'greetings', source: 'button', at: new Date() });
    expect((await audienceChats(audience)).map((c) => c.chatId)).toEqual([chat(2)]);
    expect(await audienceStopped(audience)).toBe(1);
  });

  it('a holiday greeting from the office’s screen leaves out 🔕 too, and says how to stop in each one’s language', async () => {
    const codes = [1, 2, 3].map((n) => `FR${S}${n}`);
    const audience = { sectors: [], cargoKinds: [], locales: [], codes, greeting: true };
    await stopPerson({ tgUserId: chat(1), scope: 'greetings', source: 'button', at: new Date() });
    const { id, total } = await createBroadcast({ id: randomUUID(), body: 'Navro‘z muborak!', audience }, { actorId: ownerId });
    const told = new Map<string, unknown>();
    const api = {
      sendMessage: async (to: number, _text: string, other?: { reply_markup?: unknown }) => told.set(String(to), other?.reply_markup),
    } as unknown as Api;
    try {
      expect(total).toBe(2);
      await runBroadcast(id, api);
      const button = (text: string) => ({ inline_keyboard: [[{ text, callback_data: 'nb:g' }]] });
      expect([...told.keys()].sort()).toEqual([String(chat(2)), String(chat(3))].sort());
      expect(told.get(String(chat(2)))).toEqual(button(clientLabels('ru').btnGreetingsOff));
      expect(told.get(String(chat(3)))).toEqual(button(clientLabels('uz').btnGreetingsOff));
      expect(clientLabels('ru').btnGreetingsOff).not.toBe(clientLabels('uz').btnGreetingsOff);
    } finally {
      await db.delete(broadcastRecipients).where(eq(broadcastRecipients.broadcastId, id));
      await db.delete(broadcasts).where(eq(broadcasts.id, id));
    }
  });
});

describe('the Friday greeting', () => {
  it('without an approved text nothing is listed and nothing goes', async () => {
    await runFriday(at(JAN3, '09:00'));
    await runFriday(at(JAN3, '14:00'));
    expect(await plan(JAN3)).toEqual({});
  });

  it('only who may approve the AI’s knowledge approves the text, and a figure in it is refused', async () => {
    await expect(approveFriday(FRIDAY_DEFAULT_TEXTS, { actorId: sellerId })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(approveFriday({ ...FRIDAY_DEFAULT_TEXTS, ru: 'Скидка 10%' }, { actorId: ownerId })).rejects.toMatchObject({
      code: 'greeting_figure',
    });
    expect(await fridayCampaign()).toBe('none');
  });

  it('lists in the morning, sends after two in each one’s language, and once a month', async () => {
    await approve();
    await stopPerson({ tgUserId: chat(4), scope: 'greetings', source: 'button', at: at(JAN3, '08:00') });
    await runFriday(at(JAN3, '09:00'));
    // 3 has said no language, so the bot already speaks Uzbek to them; 5 reads English and nobody approved an English text.
    expect(await plan(JAN3)).toMatchObject({ 1: 'planned', 2: 'planned', 3: 'planned', 6: 'planned' });
    expect(Object.keys(await plan(JAN3))).not.toContain('4');
    expect(Object.keys(await plan(JAN3))).not.toContain('5');
    await runFriday(at(JAN3, '13:50'));
    expect(vi.mocked(enqueue)).not.toHaveBeenCalled();

    // Between the list and the send one of them says «yozmang».
    await stopPerson({ tgUserId: chat(6), scope: 'all', source: 'words', at: at(JAN3, '12:00') });
    await runFriday(at(JAN3, '14:00'));
    expect(vi.mocked(enqueue)).toHaveBeenCalled();
    // Left out at the hand-over itself, not only at the sender's last look.
    const handed = await db.select({ chatId: broadcastRecipients.chatId }).from(broadcastRecipients).where(eq(broadcastRecipients.chatId, chat(6)));
    expect(handed).toEqual([]);
    const told = await deliver(JAN3);
    expect(told.get(chat(1))!.text).toBe(FRIDAY_DEFAULT_TEXTS.uz);
    expect(told.get(chat(2))!.text).toBe(FRIDAY_DEFAULT_TEXTS.ru);
    expect(told.get(chat(1))!.markup).toEqual({ inline_keyboard: [[{ text: expect.any(String), callback_data: 'nb:g' }]] });
    expect(told.has(chat(4)) || told.has(chat(5)) || told.has(chat(6))).toBe(false);

    await runFriday(at(JAN3, '14:10'));
    expect(await plan(JAN3)).toMatchObject({ 1: 'sent', 2: 'sent', 6: 'skipped/stopped' });
    // The next Friday of the same month greets nobody a second time…
    await runFriday(at(JAN10, '09:00'));
    expect(await plan(JAN10)).not.toHaveProperty('1');
    // …and the next month begins again.
    await runFriday(at(FEB7, '09:00'));
    expect(await plan(FEB7)).toMatchObject({ 1: 'planned', 2: 'planned' });
  });

  it('a stop that lands after the hand-over is still honoured by the sender', async () => {
    await approve();
    await runFriday(at(JAN3, '09:00'));
    await runFriday(at(JAN3, '14:00'));
    await stopPerson({ tgUserId: chat(1), scope: 'greetings', source: 'button', at: at(JAN3, '14:01') });
    const told = await deliver(JAN3);
    expect(told.has(chat(1))).toBe(false);
    expect(told.has(chat(2))).toBe(true);
    await runFriday(at(JAN3, '14:10'));
    expect(await plan(JAN3)).toMatchObject({ 1: 'skipped/stopped', 2: 'sent' });
  });

  it('⏸ Bugun yozmasin: the day is given back, not re-listed, and next Friday is free', async () => {
    await approve();
    await stopPerson({ tgUserId: chat(4), scope: 'greetings', source: 'button', at: at(JAN3, '08:00') });
    await runFriday(at(JAN3, '08:30'));
    const planned = (await greetingsPlannedOn(JAN3))!;
    const [row] = await db.select({ id: agentFirstPlans.id }).from(agentFirstPlans).where(eq(agentFirstPlans.day, JAN3)).limit(1);
    expect(planned).toBeTruthy();
    expect(await takeDayOff(sellerId, row!.id, at(JAN3, '09:00'))).toEqual({ ok: false, code: 'forbidden' });
    expect(await takeDayOff(ownerId, row!.id, at(JAN3, '09:00'))).toMatchObject({ ok: true });
    // Somebody who may be greeted again only now is not listed on a day that was given back.
    await liftStop(chat(4), 'greetings', { actorId: ownerId });
    await runFriday(at(JAN3, '09:10'));
    expect(await plan(JAN3)).not.toHaveProperty('4');
    await runFriday(at(JAN3, '14:00'));
    expect(await plan(JAN3)).toMatchObject({ 1: 'skipped/day_off', 2: 'skipped/day_off' });
    await runFriday(at(JAN10, '09:00'));
    expect(await plan(JAN10)).toMatchObject({ 1: 'planned' });
  });

  it('yesterday’s ⏸ button holds nothing back', async () => {
    await approve();
    await runFriday(at(JAN3, '09:00'));
    const { id } = (await greetingsPlannedOn(JAN3))!;
    expect(await takeDayOff(ownerId, id, at('2031-01-04', '09:00'))).toEqual({ ok: false, code: 'gone' });
    expect(await plan(JAN3)).toMatchObject({ 1: 'planned' });
  });

  it('a pause between the list and the send holds everything back', async () => {
    await approve();
    await runFriday(at(JAN3, '09:00'));
    await expect(pauseFriday({ actorId: sellerId })).rejects.toMatchObject({ code: 'forbidden' });
    await pauseFriday({ actorId: ownerId });
    await runFriday(at(JAN3, '14:00'));
    expect(await plan(JAN3)).toMatchObject({ 1: 'skipped/paused' });
    expect((await deliver(JAN3)).size).toBe(0);
  });

  it('what was not sent by half past five is not sent late, by the sender either', async () => {
    await approve();
    await runFriday(at(JAN3, '09:00'));
    await runFriday(at(JAN3, '14:00'));
    await runFriday(at(JAN3, '17:30'));
    expect(await plan(JAN3)).toMatchObject({ 1: 'skipped/window_closed' });
    expect((await deliver(JAN3)).has(chat(1))).toBe(false);
    // Nobody was greeted, so the month is not spent.
    await runFriday(at(JAN10, '09:00'));
    expect(await plan(JAN10)).toMatchObject({ 1: 'planned' });
  });

  it('a chat that blocked the bot is not greeted again; three who left after a greeting stop the greeting', async () => {
    await approve();
    await runFriday(at(JAN3, '09:00'));
    await runFriday(at(JAN3, '14:00'));
    await deliver(JAN3, [chat(4)]);
    await runFriday(at(JAN3, '14:10'));
    expect(await plan(JAN3)).toMatchObject({ 1: 'sent', 4: 'failed/blocked' });
    expect(await greetingsStopped(chat(4))).toBe(true);
    expect(await fridayCampaign()).toMatchObject({ pausedAt: null });

    await runFriday(at(FEB7, '09:00'));
    expect(await plan(FEB7)).not.toHaveProperty('4');
    await runFriday(at(FEB7, '14:00'));
    await deliver(FEB7, [chat(1), chat(2), chat(6)]);
    await runFriday(at(FEB7, '14:10'));
    expect(await fridayCampaign()).toMatchObject({ pauseReason: 'blocks' });
    await runFriday(at(FEB14, '09:00'));
    expect(await plan(FEB14)).toEqual({});
  });

  it('two sweeps at once hand the day over once', async () => {
    await approve();
    await Promise.all([runFriday(at(JAN3, '09:00')), runFriday(at(JAN3, '09:00'))]);
    await Promise.all([runFriday(at(JAN3, '14:00')), runFriday(at(JAN3, '14:00'))]);
    const c = await fridayCampaign();
    const id = greetingBroadcastId((c as { id: string }).id, JAN3, 'uz');
    const rows = await db.select().from(broadcastRecipients).where(eq(broadcastRecipients.broadcastId, id));
    expect(rows.filter((r) => r.chatId === chat(1))).toHaveLength(1);
    expect(rows.filter((r) => r.chatId === chat(6))).toHaveLength(1);
  });

  it('one migration behind: silent, and the page is told', async () => {
    await approve();
    __pretendAgentFirstBehind();
    try {
      await runFriday(at(JAN3, '09:00'));
      expect(await fridayCampaign()).toBeNull();
    } finally {
      __forgetAgentFirstReady();
    }
    expect(await plan(JAN3)).toEqual({});
  });
});

describe('the customer’s own word to the bot', () => {
  let bot: BotHarness;
  beforeAll(() => {
    bot = botHarness();
  });
  afterAll(() => bot.restore());

  it('🔕 stops greetings and answers', async () => {
    await bot.handle(tg.callback(Number(chat(1)), 5, 'nb:g'));
    await bot.settle();
    const [row] = await db.select().from(agentContactStops).where(eq(agentContactStops.tgUserId, chat(1)));
    expect(row).toMatchObject({ scope: 'greetings', source: 'button', clientId: made[0] });
    expect(bot.api.some((c) => c.method === 'answerCallbackQuery')).toBe(true);
  });

  it('a typed «yozmang» stops everything unasked, and is known by their code', async () => {
    const mark = bot.mark();
    await bot.handle(tg.text(Number(chat(2)), 'Больше не пишите мне'));
    await bot.settle();
    const [row] = await db.select().from(agentContactStops).where(eq(agentContactStops.tgUserId, chat(2)));
    expect(row).toMatchObject({ scope: 'all', source: 'words', clientId: made[1] });
    expect(bot.textsTo(Number(chat(2)), mark).length).toBeGreaterThan(0);
  });

  it('an ordinary message stops nothing', async () => {
    await bot.handle(tg.text(Number(chat(1)), 'Yukim qachon keladi?'));
    await bot.settle();
    expect(await greetingsStopped(chat(1))).toBe(false);
  });
});
