import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The AI seat's post reaches its pair (stage 1c P7) through the three doors that write rows — the event drain, the
 * instant sender, the two digests — and `reachOf` answers for the seat what is true of the pair. The seat setting and
 * the `supervisor` designations are CONFIGURATION (#183): put back in afterAll.
 */
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => {}),
}));

import { db } from '@/modules/platform/db/client';
import { agentDesignations, clients, notifications, settings, tasks, telegramLinks, users } from '@/modules/platform/db/schema';
import { emitEvent } from '@/modules/platform/events/service';
import { processPendingEvents } from '@/modules/platform/notifications/service';
import { readdress, SEAT_DIGEST_HEAD } from '@/modules/platform/notifications/seat-mail';
import { notifyStaffTelegram, queueStaffTelegram, reachOf } from '@/modules/platform/notifications/staff';
import { AGENT_SEAT_KEY } from '@/modules/platform/settings/agent-seat';
import { sendTaskDigest } from '@/modules/platform/tasks/digest';

const run = randomUUID().slice(0, 8);
let seat = '';
let first = '';
let second = '';
let other = '';
let kept: { seat: unknown; designations: (typeof agentDesignations.$inferSelect)[] };

async function person(name: string): Promise<string> {
  const phone = `+9989${Math.floor(Math.random() * 1e8).toString().padStart(8, '0')}`;
  const [row] = await db
    .insert(users)
    .values({ fullName: `${name} ${run}`, phone, passwordHash: 'x' })
    .returning({ id: users.id });
  return row!.id;
}

async function pair(ids: string[]) {
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  if (ids.length > 0) {
    await db.insert(agentDesignations).values(ids.map((userId, i) => ({ topic: 'supervisor', userId, rank: i + 1 })));
  }
}

const rowsOf = (type: string, channel = 'telegram') =>
  db
    .select({ userId: notifications.userId, payload: notifications.payload, status: notifications.status })
    .from(notifications)
    .where(
      and(eq(notifications.type, type), eq(notifications.channel, channel), inArray(notifications.userId, [seat, first, second, other])),
    );
const who = async (type: string, channel?: string) => (await rowsOf(type, channel)).map((r) => r.userId).sort();

beforeAll(async () => {
  const stored = await db.execute(sql`SELECT value FROM settings WHERE key = ${AGENT_SEAT_KEY}`);
  kept = {
    seat: ([...stored][0] as { value: unknown } | undefined)?.value,
    designations: await db.select().from(agentDesignations).where(eq(agentDesignations.topic, 'supervisor')),
  };
  [seat, first, second, other] = [await person('Seat'), await person('Birinchi'), await person('Ikkinchi'), await person('Boshqa')];
  await db.delete(settings).where(eq(settings.key, AGENT_SEAT_KEY));
  await db.execute(sql`INSERT INTO settings (key, value) VALUES (${AGENT_SEAT_KEY}, to_jsonb(${seat}::text))`);
});

beforeEach(async () => {
  await db.delete(notifications).where(inArray(notifications.userId, [seat, first, second, other]));
  await pair([first, second]);
});

afterAll(async () => {
  await db.delete(settings).where(eq(settings.key, AGENT_SEAT_KEY));
  if (kept?.seat !== undefined) {
    await db.execute(sql`INSERT INTO settings (key, value) VALUES (${AGENT_SEAT_KEY}, ${JSON.stringify(kept.seat)}::jsonb)`);
  }
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  if (kept && kept.designations.length > 0) await db.insert(agentDesignations).values(kept.designations);
  const ids = [seat, first, second, other].filter(Boolean);
  await db.delete(notifications).where(inArray(notifications.userId, ids));
  await db.delete(telegramLinks).where(inArray(telegramLinks.userId, ids));
  await db.delete(tasks).where(inArray(tasks.assigneeId, ids));
  await db.update(users).set({ active: false }).where(inArray(users.id, ids));
});

describe('the AI seat’s post goes to its pair', () => {
  it('an instant message: the pair reads it, the presser never his own, everybody else as before', async () => {
    expect(await notifyStaffTelegram({ userIds: [seat, other], type: 'LoadFinished', text: 'a' })).toBe(3);
    expect(await who('LoadFinished')).toEqual([first, second, other].sort());

    expect(await notifyStaffTelegram({ userIds: [seat], type: 'UnloadFinished', text: 'b', exceptUserId: first })).toBe(1);
    expect(await who('UnloadFinished')).toEqual([second]);
  });

  it('after a move, the post of the number it left still reaches the pair, not a mailbox nobody opens', async () => {
    const fresh = await person('Yangi raqam');
    await db.execute(sql`INSERT INTO agent_accounts (manager_user_id, role, retired_at) VALUES (${seat}::uuid, 'retired', now())`);
    await db.execute(sql`UPDATE settings SET value = to_jsonb(${fresh}::text) WHERE key = ${AGENT_SEAT_KEY}`);
    try {
      expect(await readdress(db, [seat], 'LoadFinished')).toEqual([first, second]);
      expect(await readdress(db, [fresh], 'LoadFinished')).toEqual([first, second]);
      expect(await readdress(db, [other], 'LoadFinished')).toEqual([other]);
    } finally {
      await db.execute(sql`DELETE FROM agent_accounts WHERE manager_user_id = ${seat}::uuid`);
      await db.execute(sql`UPDATE settings SET value = to_jsonb(${seat}::text) WHERE key = ${AGENT_SEAT_KEY}`);
      await db.update(users).set({ active: false }).where(eq(users.id, fresh));
    }
  });

  it('what the agent already says itself stays the seat’s', async () => {
    await notifyStaffTelegram({ userIds: [seat], type: 'CalcDone', text: 'c' });
    expect(await who('CalcDone')).toEqual([seat]);
  });

  it('nobody designated: the row is the seat’s and is not lost', async () => {
    await pair([]);
    await notifyStaffTelegram({ userIds: [seat], type: 'LoadFinished', text: 'd' });
    expect(await who('LoadFinished')).toEqual([seat]);
  });

  it('a third designated person reads nothing: the pair is two', async () => {
    await pair([first, second, other]);
    expect(await readdress(db, [seat], 'LoadFinished')).toEqual([first, second]);
  });

  it('the event drain: the bell and Telegram both go to the pair', async () => {
    const [client] = await db
      .insert(clients)
      .values({ clientCode: `SM${run.slice(0, 6)}`.toUpperCase(), name: `Mijoz ${run}`, salesManagerId: seat })
      .returning({ id: clients.id });
    await emitEvent(db, {
      type: 'DealDeferralEnded',
      entityType: 'client',
      entityId: client!.id,
      payload: { clientId: client!.id, clientCode: 'SM', dealCode: 'B-1' },
    });
    await processPendingEvents();
    expect(await who('DealDeferralEnded')).toEqual([first, second].sort());
    expect(await who('DealDeferralEnded', 'in_app')).toEqual([first, second].sort());
    await db.update(clients).set({ active: false }).where(eq(clients.id, client!.id));
  });

  it('can the bot reach the seat? — what is true of the pair', async () => {
    expect((await reachOf([seat], 'NewClientCard')).get(seat)).toBe('no_chat');
    await db.insert(telegramLinks).values({
      userId: second,
      status: 'linked',
      telegramChatId: BigInt(`77${Date.now()}`),
      linkCode: `S${run}`.toUpperCase(),
    } as unknown as typeof telegramLinks.$inferInsert);
    const reach = await reachOf([seat, other], 'NewClientCard');
    expect(reach.get(seat)).toBe('ok');
    expect(reach.get(other)).toBe('no_chat');
  });

  it('the morning list of the seat’s tasks: to both, headed as the AI’s', async () => {
    await db.insert(tasks).values({ title: `Qo‘ng‘iroq ${run}`, assigneeId: seat, createdBy: other, dueAt: new Date(), allDay: true });
    await sendTaskDigest(new Date());
    const rows = (await rowsOf('TasksDue')).filter((r) => String((r.payload as { text: string }).text).includes(run) && r.userId !== other);
    expect(rows.map((r) => r.userId).sort()).toEqual([first, second].sort());
    for (const row of rows) expect((row.payload as { text: string }).text.startsWith(SEAT_DIGEST_HEAD)).toBe(true);
  });

  it('twelve writers inside transactions at once all finish: nothing here waits for a second connection (#714)', async () => {
    const done = Promise.all(
      Array.from({ length: 12 }, () =>
        db.transaction(async (tx) => {
          await tx.execute(sql`SELECT pg_sleep(0.05)`);
          return queueStaffTelegram(tx, { userIds: [seat], type: 'LoadFinished', text: 'p' });
        }),
      ),
    );
    const late = new Promise<never>((_, no) => setTimeout(() => no(new Error('frozen')), 10_000));
    expect(await Promise.race([done, late])).toEqual(Array(12).fill(2));
  });
});
