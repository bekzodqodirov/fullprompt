import 'dotenv/config';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Writing to a customer from the AI's number in the CRM (stage 3a P5, ruling R5), through the actions the composer's
 * buttons call: the pair may, a colleague may not, and the door that DELETES a chat stays «own account only».
 */
const session = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
vi.mock('@/modules/platform/auth/session', async (original) => ({
  ...(await original<typeof import('@/modules/platform/auth/session')>()),
  getSessionUser: async () => session.user,
  requestMeta: async () => ({ ip: null, userAgent: 'seat-reply-door.integration' }),
}));
vi.mock('next/cache', async (original) => ({
  ...(await original<typeof import('next/cache')>()),
  revalidatePath: () => {},
}));
const queue = vi.hoisted(() => ({ jobs: [] as { name: string; data: unknown }[] }));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: async () => null,
}));

import { randomInt } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { roles, settings, tgAccounts, tgMessages, tgOutbox, userRoles, users } from '@/modules/platform/db/schema';
import { canReplyNow, replyAccountFor } from '@/modules/wms/crm/outbox';
import { cancelReplyAction, excludeChatAction, sendReplyAction } from '@/modules/wms/crm/reply-actions';
import { replyDoorFor, replyDoorOn } from '@/modules/wms/crm/reply-door';
import { setSetting } from '@/modules/platform/settings/service';
import { agentStory, plus, silent, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queue, 'SR');
const NOON = storyAt(storyDay(), '12:00');
let colleague = '';
let switchWas: unknown;

const as = (id: string) => {
  session.user = { id, phone: '+998000000000', username: null, fullName: 'x', locale: 'uz' };
};
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ clientId: s.ids.client, ...fields })) f.set(k, v);
  return f;
};
const send = (fields: Record<string, string>) => sendReplyAction({}, form({ body: `Salom ${s.tag}`, ...fields }));
const queued = () => db.select().from(tgOutbox).where(eq(tgOutbox.clientId, s.ids.client));

beforeAll(async () => {
  await s.setup();
  const [c] = await db
    .insert(users)
    .values({ fullName: 'Hamkasb SR', phone: `+99895${randomInt(1_000_000, 9_999_999)}`, passwordHash: 'x' })
    .returning({ id: users.id });
  colleague = c!.id;
  // Everybody here may work with chats: the refusals below are about WHOSE number, never about a missing grant.
  const [seller] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, 'sales_manager'));
  await db.insert(userRoles).values([s.ids.boss, s.ids.deputy, colleague].map((userId) => ({ userId, roleId: seller!.id })));
  switchWas = (await db.select().from(settings).where(eq(settings.key, 'tg_sending_enabled')))[0]?.value;
  await setSetting('tg_sending_enabled', true, s.ids.boss);
}, 60_000);

afterEach(async () => {
  await db.delete(tgOutbox).where(eq(tgOutbox.clientId, s.ids.client));
  await db.delete(tgMessages).where(and(eq(tgMessages.clientId, s.ids.client), eq(tgMessages.managerUserId, s.ids.boss)));
  s.end();
});

afterAll(async () => {
  if (switchWas === undefined) await db.delete(settings).where(eq(settings.key, 'tg_sending_enabled'));
  else await setSetting('tg_sending_enabled', switchWas as boolean, s.ids.boss);
  await db.delete(userRoles).where(inArray(userRoles.userId, [s.ids.boss, s.ids.deputy, colleague]));
  await db.update(users).set({ active: false }).where(eq(users.id, colleague));
  await s.teardown();
}, 60_000);

/** The customer writes to the AI's number — the only thing that lets anybody answer from it. */
async function customerWrote(): Promise<void> {
  await s.begin(NOON);
  await s.customer(NOON, `Assalomu alaykum ${s.tag}`, s.model([[silent()]]));
  await db.update(tgAccounts).set({ lastSeenAt: sql`now()` }).where(eq(tgAccounts.id, s.ids.account));
}

describe('the reply box on a coded client the AI talks to', () => {
  it('nobody is offered the number before the customer wrote to it', async () => {
    await s.begin(NOON);
    expect(await replyDoorFor(s.ids.client, s.ids.boss)).toBeNull();
    expect(await replyDoorOn(s.ids.client, s.ids.boss, s.ids.seat)).toBeNull();
  });

  it('rahbar and o‘rinbosar write from the AI’s number, under their own name in the records', async () => {
    await customerWrote();
    for (const who of [s.ids.boss, s.ids.deputy]) {
      expect(await replyDoorFor(s.ids.client, who)).toEqual({ managerUserId: s.ids.seat, peerId: s.peer, seat: true });
      expect(await canReplyNow(s.ids.client, who)).toBe(true);
      as(who);
      expect(await send({ account: s.ids.seat })).toEqual({ ok: true });
    }
    expect((await queued()).map((r) => [r.managerUserId, r.queuedBy]).sort()).toEqual(
      [[s.ids.seat, s.ids.boss], [s.ids.seat, s.ids.deputy]].sort(),
    );
  });

  it('a colleague outside the pair gets no box, and a forged post is refused', async () => {
    await customerWrote();
    expect(await replyDoorFor(s.ids.client, colleague)).toBeNull();
    expect(await canReplyNow(s.ids.client, colleague)).toBe(false);
    as(colleague);
    for (const account of [s.ids.seat, s.ids.seat.toUpperCase(), '', 'x']) {
      expect(await send({ account }), account).toEqual({ error: 'not_your_conversation' });
    }
    expect(await queued()).toHaveLength(0);
  });

  it('a page that names no account never sends from the AI’s number', async () => {
    await customerWrote();
    as(s.ids.boss);
    expect(await send({})).toEqual({ error: 'not_your_conversation' });
    expect(await queued()).toHaveLength(0);
  });

  it('another person’s own number is nobody’s but theirs, the pair included', async () => {
    await customerWrote();
    // The rahbar talks to the same customer from their own Telegram.
    await db.insert(tgMessages).values({
      clientId: s.ids.client, managerUserId: s.ids.boss, peerId: s.peer, tgMessageId: BigInt(randomInt(1, 2_000_000_000)),
      direction: 'in', body: 'shaxsiy', sentAt: plus(NOON, 1000),
    });
    // Their own conversation is what their box draws…
    expect(await replyDoorFor(s.ids.client, s.ids.boss)).toMatchObject({ managerUserId: s.ids.boss, seat: false });
    // …the box drawn for the AI's number still means the AI's (L17: posted, never chosen again)…
    expect(await replyDoorOn(s.ids.client, s.ids.boss, s.ids.seat)).toMatchObject({ managerUserId: s.ids.seat, seat: true });
    // …and the deputy speaks for the seat, not for the rahbar.
    as(s.ids.deputy);
    expect(await send({ account: s.ids.boss })).toEqual({ error: 'not_your_conversation' });
    expect(await replyDoorFor(s.ids.client, s.ids.deputy)).toMatchObject({ managerUserId: s.ids.seat, seat: true });
  });

  it('what the pair queued it can take back; a colleague cannot', async () => {
    await customerWrote();
    as(s.ids.boss);
    await send({ account: s.ids.seat });
    const [row] = await queued();
    as(colleague);
    expect(await cancelReplyAction({}, form({ id: row!.id }))).toEqual({ error: 'not_your_conversation' });
    as(s.ids.deputy);
    expect(await cancelReplyAction({}, form({ id: row!.id }))).toEqual({ ok: true });
  });

  it('«Bu chatni olmang» stays with the account’s own holder: the pair cannot purge the AI’s chat', async () => {
    await customerWrote();
    expect(await replyAccountFor(s.ids.client, s.ids.boss)).toBeNull();
    as(s.ids.boss);
    expect(await excludeChatAction({}, form({}))).toMatchObject({ error: 'not_your_conversation' });
    const kept = await db.select({ id: tgMessages.id }).from(tgMessages).where(eq(tgMessages.clientId, s.ids.client));
    expect(kept.length).toBeGreaterThan(0);
  });
});
