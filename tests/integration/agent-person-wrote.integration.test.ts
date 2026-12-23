import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { db, pgClient } from '@/modules/platform/db/client';
import { agentDrafts, agentOutbox, clients, tgMessageFlags, tgMessages, tgOutbox, users } from '@/modules/platform/db/schema';
import { personLinesSince, personWroteSince } from '@/modules/wms/agent/person-wrote';

/**
 * «Has a PERSON of ours written in this chat since that line?» (person-wrote.ts) — asked by everything the machine may
 * still owe a customer: the holding sentence, the relay of a person's answer, the question itself. Too wide, and the
 * AI's own reply reads as a colleague's hand and the customer is never told what became of his question; too narrow,
 * and the machine speaks over the person who has just answered him. So each thing that is NOT a person is here by name,
 * beside the two that are: a line typed on the phone, and a reply on its way from the CRM.
 *
 * KNOWN EDGE, stated and not pinned: a send of the AI's whose outcome nobody learnt (`unknown` — the listener died in
 * the middle, the answer was lost) keeps no Telegram id, so when that message is stored after all no outbox row owns
 * it and it reads as a person's. The older readers have the same edge (the send step's `human_replied`, the run's
 * `humanActive`, the sweep's second step). It errs on the quiet side: nothing more is said, and the card already asks
 * a person to look at the chat.
 */

const STAMP = Date.now();
const PEER = BigInt(STAMP) * 100n;
/** When the customer wrote the line every question here is asked from. */
const AT = new Date(STAMP - 30 * 60_000);
const MIN = 60_000;
/** That line's Telegram id. */
const ASKED = 500n;

let ownerId = '';
let otherId = '';
let clientId = '';
let random = 0n;

/** Asked from the customer's line, as the three readers ask it. */
const wrote = () => personWroteSince({ managerUserId: ownerId, peerId: PEER, tgMessageId: ASKED, at: AT }, db);
const later = (minutes: number) => new Date(AT.getTime() + minutes * MIN);

/** A stored line of the chat, as the listener keeps it. */
async function line(
  tgMessageId: bigint,
  direction: 'in' | 'out',
  over: { managerUserId?: string; peerId?: bigint; sentAt?: Date; body?: string; hasMedia?: boolean } = {},
): Promise<string> {
  const [row] = await db
    .insert(tgMessages)
    .values({
      clientId,
      managerUserId: over.managerUserId ?? ownerId,
      peerId: over.peerId ?? PEER,
      tgMessageId,
      direction,
      body: over.body ?? 'Yukingiz ertaga chiqadi.',
      hasMedia: over.hasMedia ?? false,
      sentAt: over.sentAt ?? later(5),
    })
    .returning({ id: tgMessages.id });
  return row!.id;
}

/** The AI's own send of that line — the outbox row that owns the Telegram id. */
async function sentByAi(tgMessageId: bigint): Promise<void> {
  const chat = { managerUserId: ownerId, peerId: PEER, clientId };
  const [draft] = await db
    .insert(agentDrafts)
    .values({ ...chat, anchorTgMessageId: ASKED, status: 'approved' })
    .returning({ id: agentDrafts.id });
  random += 1n;
  await db.insert(agentOutbox).values({
    ...chat,
    draftId: draft!.id,
    body: 'Yukingiz ertaga chiqadi.',
    randomId: BigInt(STAMP) * 1000n + random,
    answersTgMessageId: ASKED,
    status: 'sent',
    sentAt: later(5),
    tgMessageId,
    queuedBy: ownerId,
  });
}

/** A colleague's reply in the CRM's own queue — a message only once the listener has sent it. */
async function crmReply(status: 'queued' | 'sending' | 'sent' | 'failed' | 'cancelled', queuedAt: Date): Promise<void> {
  await db.insert(tgOutbox).values({
    clientId,
    managerUserId: ownerId,
    peerId: PEER,
    body: 'Ha, olib kelamiz.',
    status,
    queuedBy: ownerId,
    queuedAt,
    sentAt: status === 'sent' ? queuedAt : null,
  });
}

async function clear(): Promise<void> {
  for (const id of [ownerId, otherId]) {
    await db.delete(agentOutbox).where(eq(agentOutbox.managerUserId, id));
    await db.delete(agentDrafts).where(eq(agentDrafts.managerUserId, id));
    await db.delete(tgOutbox).where(eq(tgOutbox.managerUserId, id));
    // Their flags go with them (ON DELETE CASCADE).
    await db.delete(tgMessages).where(eq(tgMessages.managerUserId, id));
  }
}

beforeAll(async () => {
  const tail = String(STAMP).slice(-7);
  const made = await db
    .insert(users)
    .values([
      { phone: `+99897${tail}`, fullName: `Agent person wrote ${STAMP}`, passwordHash: 'x' },
      { phone: `+99896${tail}`, fullName: `Agent person wrote, the other account ${STAMP}`, passwordHash: 'x' },
    ])
    .returning({ id: users.id });
  ownerId = made[0]!.id;
  otherId = made[1]!.id;
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `PW${String(STAMP).slice(-8)}`, name: `Agent person wrote ${STAMP}` })
    .returning({ id: clients.id });
  clientId = c!.id;
});

beforeEach(async () => {
  await clear();
  await line(ASKED, 'in', { sentAt: AT });
});

afterAll(async () => {
  await clear();
  await db.delete(clients).where(eq(clients.id, clientId));
  for (const id of [ownerId, otherId]) await db.delete(users).where(eq(users.id, id));
  await pgClient.end();
});

describe('a person is a line of ours that no send of the AI’s owns', () => {
  it('nobody has written since: no — and the customer’s own next line is not ours', async () => {
    expect(await wrote()).toBe(false);
    await line(501n, 'in');
    expect(await wrote()).toBe(false);
  });

  it('typed on the phone after it: yes', async () => {
    await line(501n, 'out');
    expect(await wrote()).toBe(true);
  });

  it('typed before it: no — that answered something else', async () => {
    await line(499n, 'out', { sentAt: later(-5) });
    expect(await wrote()).toBe(false);
  });

  it('the AI’s own message: no — and a person’s beside it still counts', async () => {
    await line(501n, 'out');
    await sentByAi(501n);
    expect(await wrote()).toBe(false);
    await line(502n, 'out');
    expect(await wrote()).toBe(true);
  });

  it('the account’s own Telegram Business robot («hozir band man»): no', async () => {
    const messageId = await line(501n, 'out');
    await db.insert(tgMessageFlags).values({ messageId, autoSent: true });
    expect(await wrote()).toBe(false);
  });

  it('a line deleted since: no — the customer has it no longer', async () => {
    const messageId = await line(501n, 'out');
    // The listener's note of a line that still stands says nothing about it.
    await db.insert(tgMessageFlags).values({ messageId });
    expect(await wrote()).toBe(true);
    await db.update(tgMessageFlags).set({ deletedAt: later(6) }).where(eq(tgMessageFlags.messageId, messageId));
    expect(await wrote()).toBe(false);
  });

  it('another customer’s chat, or the same customer on another account: no', async () => {
    await line(501n, 'out', { peerId: PEER + 1n });
    await line(501n, 'out', { managerUserId: otherId });
    expect(await wrote()).toBe(false);
  });
});

describe('a colleague’s reply still on its way from the CRM', () => {
  it.each(['queued', 'sending'] as const)('%s after the line: yes — in seconds the customer has it', async (status) => {
    await crmReply(status, later(5));
    expect(await wrote()).toBe(true);
  });

  it('queued before the line: no — it answers an earlier one', async () => {
    await crmReply('queued', later(-1));
    expect(await wrote()).toBe(false);
  });

  it.each(['failed', 'cancelled'] as const)('%s: no — the customer never got it', async (status) => {
    await crmReply(status, later(5));
    expect(await wrote()).toBe(false);
  });

  it('sent: the message itself says so, not the queue — taken back in Telegram, it answers nothing any more', async () => {
    await crmReply('sent', later(5));
    const messageId = await line(501n, 'out');
    expect(await wrote()).toBe(true);
    await db.insert(tgMessageFlags).values({ messageId, deletedAt: later(7) });
    expect(await wrote()).toBe(false);
  });
});

describe('WHAT a person wrote — the closed card prints it under the rule that closed the question over it', () => {
  const read = (limit = 10) => personLinesSince({ managerUserId: ownerId, peerId: PEER, tgMessageId: ASKED, at: AT }, limit, db);
  const words = async (limit?: number) => (await read(limit)).map((l) => l.body);

  it('his lines, oldest first, a reply on its way after them — nothing of the customer’s, the AI’s, the robot’s, another chat’s', async () => {
    /** Whatever stands in the chat, «did he write» and «what did he write» say the same. */
    const agree = async () => expect((await read(1)).length > 0).toBe(await wrote());
    await line(499n, 'out', { sentAt: later(-5), body: 'oldin yozgani' });
    await line(501n, 'in', { sentAt: later(1), body: 'mijozniki' });
    await line(502n, 'out', { sentAt: later(2), body: 'AI yozgani' });
    await sentByAi(502n);
    await db.insert(tgMessageFlags).values({ messageId: await line(503n, 'out', { sentAt: later(3), body: 'hozir band man' }), autoSent: true });
    await db.insert(tgMessageFlags).values({ messageId: await line(504n, 'out', { sentAt: later(4), body: 'o‘chirgani' }), deletedAt: later(5) });
    await line(505n, 'out', { peerId: PEER + 1n, body: 'boshqa chatda' });
    await line(505n, 'out', { managerUserId: otherId, body: 'boshqa akkauntda' });
    await crmReply('failed', later(5));
    await agree();
    expect(await read()).toEqual([]);

    const first = await line(506n, 'out', { sentAt: later(6), body: 'hozir' });
    await agree();
    const photo = await line(507n, 'out', { sentAt: later(7), body: '', hasMedia: true });
    await crmReply('queued', later(8));
    await agree();
    expect(await read()).toEqual([
      { messageId: first, attachmentId: null, body: 'hozir', hasMedia: false },
      { messageId: photo, attachmentId: null, body: '', hasMedia: true },
      { messageId: null, attachmentId: null, body: 'Ha, olib kelamiz.', hasMedia: false },
    ]);
  });

  it('cut to his newest, the last word last; two lines of one second stand as Telegram numbered them', async () => {
    await line(501n, 'out', { sentAt: later(1), body: 'bir' });
    await line(503n, 'out', { sentAt: later(2), body: 'uch' });
    await line(502n, 'out', { sentAt: later(2), body: 'ikki' });
    await line(504n, 'out', { sentAt: later(3), body: 'to‘rt' });
    expect(await words()).toEqual(['bir', 'ikki', 'uch', 'to‘rt']);
    expect(await words(2)).toEqual(['uch', 'to‘rt']);
  });
});
