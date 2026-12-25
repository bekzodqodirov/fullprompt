import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** An alarm's drain kick would start pg-boss in the test process; the ROW is what is asserted. */
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => {}),
}));

import { db, pgClient } from '@/modules/platform/db/client';
import { agentConfig, notifications, settings, tgAccounts, users } from '@/modules/platform/db/schema';
import { AGENT_SEAT_KEY, agentSeatUserId, machineHands, seatUserIds } from '@/modules/platform/settings/agent-seat';
import { accountPanel, setAccountState } from '@/modules/wms/agent/account-state';
import {
  markReserveChecked,
  readReserve,
  reserveCandidates,
  setReserve,
  setReserveRamp,
  switchToReserve,
} from '@/modules/wms/agent/accounts';
import { __forgetAgentAccountsReady, __pretendAgentAccountsBehind } from '@/modules/wms/agent/config';
import { machineMayTouch } from '@/modules/wms/agent/machine-owner';
import { purgeAgentChat } from '@/modules/wms/agent/purge';
import { sendsToday } from '@/modules/wms/agent/today';
import { accountRestricted, announceSessionDeadToOthers } from '@/modules/wms/crm/account-alarm';
import { clearAccountPause } from '@/modules/wms/crm/account-guard';

/**
 * «Raqam holati» and «Zaxira raqam» (stage 7 P3, P4) against a real database, on this file's own people and
 * accounts. `agent_config`, the seat setting, `agent_accounts` and the designations are CONFIGURATION (#183): put
 * back in afterAll. Fixture users wrote audit rows, so they are deactivated and never deleted.
 */

const STAMP = Date.now();
const made: string[] = [];
const accounts: string[] = [];
const boss = { id: '', roles: ['super_admin'] };
let main = '';
let mainAccount = '';
let reserve = '';
let holder = '';
let keptConfig: typeof agentConfig.$inferSelect;
let keptSeat: (typeof settings.$inferSelect)[] = [];
type Row = Record<string, unknown>;
let keptAccounts: Row[] = [];
let keptPeople: Row[] = [];
const ctx = () => ({ actorId: boss.id, ip: null, userAgent: 'test' });

async function person(tag: string): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({
      phone: `+99893${String(STAMP + made.length).slice(-7)}`,
      fullName: `Agent zaxira ${tag} ${STAMP}`,
      passwordHash: 'x',
    })
    .returning({ id: users.id });
  made.push(u!.id);
  return u!.id;
}

async function account(userId: string, over: Partial<typeof tgAccounts.$inferInsert> = {}): Promise<string> {
  const [a] = await db
    .insert(tgAccounts)
    .values({
      managerUserId: userId,
      tgPhone: `+99892${String(STAMP + accounts.length).slice(-7)}`,
      sessionEnc: 'v1.x.y.z',
      status: 'active',
      workAccount: true,
      lastSeenAt: new Date(),
      tgUsername: `zaxira_${STAMP}`,
      tgUsernameCheckedAt: new Date(),
      ...over,
    })
    .returning({ id: tgAccounts.id });
  accounts.push(a!.id);
  return a!.id;
}

const messagesTo = (ids: string[], type: 'AgentAccountState' | 'TgAccountPaused' | 'TelegramSessionEnded') =>
  db
    .select({ userId: notifications.userId, payload: notifications.payload })
    .from(notifications)
    .where(and(inArray(notifications.userId, ids), eq(notifications.type, type), gte(notifications.createdAt, new Date(STAMP))));

const seatIs = (id: string) =>
  db.insert(settings).values({ key: AGENT_SEAT_KEY, value: id }).onConflictDoUpdate({ target: settings.key, set: { value: id } });

const moved = async () => {
  await seatIs(main);
  await setReserve(boss, reserve, ctx());
  await switchToReserve(boss, ctx());
};

const notesOf = async (who: string, peer: bigint) => ({
  chat: [
    ...(await db.execute<Row>(
      sql`SELECT locale, muted_at IS NOT NULL AS muted, mute_reason FROM agent_conversations WHERE manager_user_id = ${who}::uuid AND peer_id = ${String(peer)}::bigint`,
    )),
  ][0],
  record: [
    ...(await db.execute<Row>(
      sql`SELECT goal, next_step FROM agent_conversation_record WHERE manager_user_id = ${who}::uuid AND peer_id = ${String(peer)}::bigint`,
    )),
  ][0],
});

const rowOf = async (id: string) =>
  [...(await db.execute<Row>(sql`SELECT * FROM agent_accounts WHERE manager_user_id = ${id}::uuid`))][0];

const dropChats = async () => {
  for (const table of ['agent_conversation_record', 'agent_conversations', 'tg_messages']) {
    for (const id of [main, reserve]) await db.execute(sql`DELETE FROM ${sql.identifier(table)} WHERE manager_user_id = ${id}::uuid`);
  }
};

beforeAll(async () => {
  [keptConfig] = (await db.select().from(agentConfig).where(eq(agentConfig.id, 1))) as [typeof agentConfig.$inferSelect];
  keptSeat = await db.select().from(settings).where(eq(settings.key, AGENT_SEAT_KEY));
  keptAccounts = [...(await db.execute<Row>(sql`SELECT * FROM agent_accounts`))];
  keptPeople = [...(await db.execute<Row>(sql`SELECT * FROM agent_designations`))];
  boss.id = await person('rahbar');
  main = await person('asosiy');
  mainAccount = await account(main);
  reserve = await person('zaxira');
  await account(reserve);
  holder = await person('telefon');
});

beforeEach(async () => {
  await db.execute(sql`DELETE FROM agent_accounts`);
  await dropChats();
  await db.execute(sql`DELETE FROM agent_designations`);
  await db.execute(sql`INSERT INTO agent_designations (topic, user_id, created_by) VALUES ('seat_phone', ${holder}::uuid, ${boss.id}::uuid), ('supervisor', ${boss.id}::uuid, ${boss.id}::uuid)`);
  await db.execute(sql`DELETE FROM tg_account_guard WHERE account_id = ${mainAccount}::uuid`);
  await db.update(tgAccounts).set({ status: 'active', lastError: null }).where(eq(tgAccounts.id, mainAccount));
  await db.update(agentConfig).set({ ownerUserId: main, mode: 'off', sessionExclusiveAt: null, sessionExclusiveBy: null, startedAt: new Date('2025-01-01T00:00:00Z') }).where(eq(agentConfig.id, 1));
  await db.delete(settings).where(eq(settings.key, AGENT_SEAT_KEY));
  await db.delete(notifications).where(inArray(notifications.userId, made));
});

afterAll(async () => {
  try {
    await dropChats();
    await db.execute(sql`DELETE FROM agent_accounts`);
    await db.execute(sql`DELETE FROM agent_designations`);
    for (const [table, rows] of [['agent_accounts', keptAccounts], ['agent_designations', keptPeople]] as const) {
      for (const r of rows) {
        await db.execute(sql`INSERT INTO ${sql.identifier(table)} SELECT * FROM jsonb_populate_record(NULL::${sql.identifier(table)}, ${JSON.stringify(r)}::text::jsonb)`);
      }
    }
    await db.update(agentConfig).set(keptConfig).where(eq(agentConfig.id, 1));
    await db.delete(settings).where(eq(settings.key, AGENT_SEAT_KEY));
    if (keptSeat.length) await db.insert(settings).values(keptSeat);
    await db.delete(notifications).where(inArray(notifications.userId, made));
    await db.delete(tgAccounts).where(inArray(tgAccounts.id, accounts));
    await db.update(users).set({ active: false }).where(inArray(users.id, made));
  } finally {
    await pgClient.end();
  }
});

describe('the number Telegram limited', () => {
  const alarmAccount = () => ({ id: mainAccount, managerUserId: main, managerName: `Agent zaxira asosiy ${STAMP}` });
  const limited = () => accountRestricted(alarmAccount(), { pause: 'peer_flood', code: 'PEER_FLOOD' });

  it('tells whoever holds the phone what to do, and nobody twice', async () => {
    await limited();
    const paused = await messagesTo([main, holder, boss.id], 'TgAccountPaused');
    const state = await messagesTo([main, holder, boss.id], 'AgentAccountState');
    expect(paused.map((r) => r.userId)).toContain(main);
    expect(String((paused[0]!.payload as { text?: string }).text)).toContain('@SpamBot');
    expect(state.map((r) => r.userId)).toContain(holder);
    const all = [...paused, ...state].map((r) => r.userId);
    expect(all.length, 'one message a person').toBe(new Set(all).size);
    await limited();
    expect((await messagesTo([holder], 'AgentAccountState')).length, 'a second refusal of one pause').toBe(1);
  });

  it('says nothing about steps for a seller’s own number', async () => {
    await db.update(agentConfig).set({ ownerUserId: reserve }).where(eq(agentConfig.id, 1));
    await limited();
    expect(await messagesTo([holder], 'AgentAccountState')).toEqual([]);
    const [own] = await messagesTo([main], 'TgAccountPaused');
    expect(String((own!.payload as { text?: string }).text)).not.toContain('@SpamBot');
  });

  it('one migration behind, the old alarm goes out as it did', async () => {
    __pretendAgentAccountsBehind();
    try {
      await limited();
      expect(await messagesTo([holder], 'AgentAccountState')).toEqual([]);
      expect(await messagesTo([main], 'TgAccountPaused')).toHaveLength(1);
      expect(await accountPanel(main)).toBeNull();
      expect(await readReserve()).toBeNull();
    } finally {
      __forgetAgentAccountsReady();
    }
  });

  it('a closed number also reaches whoever holds the reserve’s phone', async () => {
    await db.execute(sql`INSERT INTO agent_designations (topic, user_id, created_by) VALUES ('reserve_phone', ${reserve}::uuid, ${boss.id}::uuid)`);
    await announceSessionDeadToOthers(alarmAccount(), 'SESSION_REVOKED');
    expect((await messagesTo([holder, reserve], 'AgentAccountState')).map((r) => r.userId)).toEqual([holder]);
    await db.delete(notifications).where(inArray(notifications.userId, made));
    await announceSessionDeadToOthers(alarmAccount(), 'USER_DEACTIVATED_BAN');
    expect((await messagesTo([holder, reserve], 'AgentAccountState')).map((r) => r.userId).sort()).toEqual([holder, reserve].sort());
  });

  it('a person’s date is kept, with a quiet week after it, and dies with the next pause', async () => {
    const now = new Date();
    const day = (n: number) => new Date(now.getTime() + 5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
    await expect(setAccountState(boss, mainAccount, 'limited', day(3), ctx(), now)).rejects.toMatchObject({ code: 'not_paused' });
    await limited();
    await expect(setAccountState({ id: holder, roles: [] }, mainAccount, 'limited', day(3), ctx(), now)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(setAccountState(boss, mainAccount, 'limited', day(-1), ctx(), now)).rejects.toMatchObject({ code: 'bad_date' });
    await expect(setAccountState(boss, mainAccount, 'limited', '2027-02-30', ctx(), now)).rejects.toMatchObject({ code: 'bad_date' });
    await setAccountState(boss, mainAccount, 'limited', day(3), ctx(), now);
    expect(await accountPanel(main, now)).toMatchObject({ state: 'limited', stated: 'limited', writeFirstOffUntil: day(10) });
    await setAccountState(boss, mainAccount, 'frozen', null, ctx(), now);
    expect(await accountPanel(main, now)).toMatchObject({ state: 'frozen' });
    // «Frozen» is news to the holder of the phone; the one who typed it needs no message.
    expect((await messagesTo([boss.id, holder], 'AgentAccountState')).filter((r) => String((r.payload as { text?: string }).text).includes('MUZLATDI')).map((r) => r.userId)).toEqual([holder]);

    await clearAccountPause(boss, mainAccount, ctx());
    expect((await accountPanel(main, now))!.state).toBe('ok');
    await limited();
    expect(await accountPanel(main, now)).toMatchObject({ state: 'limited', stated: null });
  });
});

describe('the reserve', () => {
  it('is somebody else’s connected work account, named by whoever governs the AI', async () => {
    expect((await reserveCandidates()).map((c) => c.id).filter((id) => made.includes(id))).toEqual([reserve]);
    await expect(setReserve({ id: main, roles: [] }, reserve, ctx())).rejects.toMatchObject({ code: 'forbidden' });
    for (const id of [main, holder]) await expect(setReserve(boss, id, ctx())).rejects.toMatchObject({ code: 'not_candidate' });
    await setReserve(boss, reserve, ctx());
    expect(await readReserve()).toMatchObject({ userId: reserve, bridge: 'live', paused: false, workAccount: true, rampPerDay: 20, phoneCheckedAt: null });
  });

  it('keeps the figure and the day the phone was checked; nobody named, nothing to keep', async () => {
    await expect(setReserveRamp(boss, 30, ctx())).rejects.toMatchObject({ code: 'no_reserve' });
    await setReserve(boss, reserve, ctx());
    for (const bad of [0, 81, 2.5, Number.NaN]) await expect(setReserveRamp(boss, bad, ctx())).rejects.toMatchObject({ code: 'bad_ramp' });
    await setReserveRamp(boss, 30, ctx());
    await markReserveChecked(boss, ctx());
    const r = await readReserve();
    expect(r!.rampPerDay).toBe(30);
    expect(r!.phoneCheckedAt).not.toBeNull();
    await setReserve(boss, null, ctx());
    expect(await readReserve()).toBeNull();
  });

  it('a missing condition refuses the move, and nothing is touched by the try', async () => {
    await expect(switchToReserve(boss, ctx())).rejects.toMatchObject({ code: 'no_reserve' });
    await setReserve(boss, reserve, ctx());
    await expect(switchToReserve({ id: main, roles: [] }, ctx())).rejects.toMatchObject({ code: 'forbidden' });
    const mine = eq(tgAccounts.managerUserId, reserve);
    for (const [broken, code] of [
      [{ workAccount: false }, 'reserve_not_work'],
      [{ tgUsername: null }, 'reserve_no_handle'],
      [{ lastSeenAt: new Date(Date.now() - 86_400_000) }, 'reserve_quiet'],
      [{ status: 'signed_out' as const }, 'reserve_signed_out'],
    ] as const) {
      const [was] = await db.select().from(tgAccounts).where(mine);
      await db.update(tgAccounts).set(broken).where(mine);
      try {
        await expect(switchToReserve(boss, ctx())).rejects.toMatchObject({ code });
      } finally {
        await db.update(tgAccounts).set({ workAccount: was!.workAccount, tgUsername: was!.tgUsername, lastSeenAt: was!.lastSeenAt, status: was!.status }).where(mine);
      }
    }
    expect((await rowOf(reserve))!.ramp_started_at).toBeNull();
    expect((await db.select().from(agentConfig))[0]!.ownerUserId).toBe(main);
  });

  it('the AI stands off, the seat follows, and the new number starts slowly', async () => {
    await db.insert(settings).values({ key: AGENT_SEAT_KEY, value: main });
    await db.update(agentConfig).set({ mode: 'shadow', sessionExclusiveAt: new Date(), sessionExclusiveBy: main }).where(eq(agentConfig.id, 1));
    await setReserve(boss, reserve, ctx());
    await switchToReserve(boss, ctx());
    const [config] = await db.select().from(agentConfig).where(eq(agentConfig.id, 1));
    expect(config).toMatchObject({ mode: 'off', ownerUserId: reserve, sessionExclusiveAt: null });
    expect(await agentSeatUserId()).toBe(reserve);
    expect((await rowOf(main))!.role).toBe('retired');
    expect((await rowOf(reserve))!.role).toBe('main');
    expect(await readReserve(), 'no reserve is left behind').toBeNull();
    // An agent two years old, a number one day old.
    expect((await sendsToday(reserve, config!.startedAt, new Date(), 80)).ceiling).toBe(20);
    expect((await sendsToday(main, config!.startedAt, new Date(), 80)).ceiling).toBe(80);
  });

  it('a move that died half way leaves a slow number, and never offers itself as its own reserve', async () => {
    await setReserve(boss, reserve, ctx());
    await db.execute(sql`UPDATE agent_accounts SET ramp_started_at = now() WHERE role = 'reserve'`);
    await db.update(agentConfig).set({ ownerUserId: reserve }).where(eq(agentConfig.id, 1));
    expect(await readReserve()).toBeNull();
    await setReserve(boss, null, ctx());
    expect((await rowOf(reserve))!.ramp_started_at, 'clearing the reserve keeps the ramp').not.toBeNull();
  });
});

/**
 * After the move the old number is still the AI's in every question «whose is this»: its customers were won by the
 * machine, and a new SIM is not a new employee.
 */
describe('what the old number won', () => {
  const PEER = 771_000_000_000n + BigInt(STAMP % 1_000_000_000);
  const note = async (who: string, peer: bigint, over: { locale?: string; muted?: string; goal?: string }) => {
    await db.execute(sql`
      INSERT INTO agent_conversations (manager_user_id, peer_id, locale, muted_at, mute_reason)
      VALUES (${who}::uuid, ${String(peer)}::bigint, ${over.locale ?? null}, ${over.muted ? new Date().toISOString() : null}::timestamptz, ${over.muted ?? null})`);
    if (over.goal) {
      await db.execute(sql`
        INSERT INTO agent_conversation_record (manager_user_id, peer_id, goal, next_step)
        VALUES (${who}::uuid, ${String(peer)}::bigint, ${over.goal}, 'ertaga yozadi')`);
    }
  };

  it('stays the machine’s: its leads, deals and clients are in the new number’s hands, a colleague’s are not', async () => {
    await moved();
    expect(await seatUserIds()).toEqual([reserve, main]);
    const hands = await machineHands(reserve);
    expect([...hands].sort()).toEqual([main, reserve].sort());
    expect(machineMayTouch({ kind: 'lead', ownerId: main }, hands)).toBe(true);
    expect(machineMayTouch({ kind: 'deal', ownerId: main, clientSellerId: reserve }, hands)).toBe(true);
    expect(machineMayTouch({ kind: 'client', sellerId: holder }, hands)).toBe(false);
    // An AI that answers from a person's own account has that person's hands and nobody else's.
    expect(await machineHands(holder)).toEqual([holder]);
  });

  it('a second move keeps the first number too, and going back to a number names it once', async () => {
    await moved();
    await setReserve(boss, main, ctx());
    expect((await rowOf(main))!.retired_at, 'waiting as the reserve, its customers are still the machine’s').not.toBeNull();
    expect([...(await seatUserIds())].sort()).toEqual([main, reserve].sort());
    await switchToReserve(boss, ctx());
    expect(await seatUserIds()).toEqual([main, reserve]);
    expect((await rowOf(main))!.role).toBe('main');
  });

  it('a seller’s own account the AI answered from is not retired: he keeps his customers', async () => {
    await note(main, PEER, { locale: 'ru', goal: 'stul' });
    await setReserve(boss, reserve, ctx());
    await switchToReserve(boss, ctx());
    expect((await db.select().from(agentConfig))[0]!.ownerUserId).toBe(reserve);
    expect(await rowOf(main)).toBeUndefined();
    expect(await seatUserIds()).not.toContain(main);
    expect(await notesOf(reserve, PEER)).toEqual({ chat: undefined, record: undefined });
  });

  it('a move that died after its first step: the old number still owns its customers', async () => {
    await seatIs(main);
    await db.execute(sql`INSERT INTO agent_accounts (manager_user_id, role, retired_at) VALUES (${main}::uuid, 'main', now())`);
    expect(await seatUserIds()).toEqual([main]);
    await seatIs(reserve);
    expect(await seatUserIds()).toEqual([reserve, main]);
  });

  it('the notes go with it, and never over what the new number already knows', async () => {
    await note(main, PEER, { locale: 'ru', goal: 'stul, 5 kub' });
    await note(main, PEER + 1n, { muted: 'mijoz so‘radi' });
    await note(main, PEER + 2n, { locale: 'ru', goal: 'eski' });
    await note(reserve, PEER + 2n, { locale: 'en', goal: 'yangi' });
    await moved();
    expect(await notesOf(reserve, PEER)).toEqual({
      chat: { locale: 'ru', muted: false, mute_reason: null },
      record: { goal: 'stul, 5 kub', next_step: 'ertaga yozadi' },
    });
    expect((await notesOf(reserve, PEER + 1n)).chat).toEqual({ locale: null, muted: true, mute_reason: 'mijoz so‘radi' });
    expect(await notesOf(reserve, PEER + 2n)).toEqual({
      chat: { locale: 'en', muted: false, mute_reason: null },
      record: { goal: 'yangi', next_step: 'ertaga yozadi' },
    });
    expect((await notesOf(main, PEER)).record, 'the old number keeps its own').toBeDefined();
  });

  it('«🚫 Shaxsiy» on the old chat takes the carried copy too — unless he has written to the new number since', async () => {
    await note(main, PEER, { locale: 'ru', goal: 'stul' });
    await note(main, PEER + 1n, { locale: 'ru', goal: 'stol' });
    await moved();
    await db.execute(sql`
      INSERT INTO tg_messages (id, manager_user_id, peer_id, tg_message_id, direction, body, sent_at, lead_id, client_id)
      SELECT ${randomUUID()}::uuid, ${reserve}::uuid, ${String(PEER + 1n)}::bigint, 1, 'in', 'salom', now(), NULL, id FROM clients LIMIT 1`);
    await db.execute(sql`UPDATE agent_conversation_record SET rev = 1 WHERE manager_user_id = ${reserve}::uuid AND peer_id = ${String(PEER + 1n)}::bigint`);
    await purgeAgentChat(main, PEER);
    await purgeAgentChat(main, PEER + 1n);
    expect(await notesOf(reserve, PEER)).toEqual({ chat: undefined, record: undefined });
    expect((await notesOf(reserve, PEER + 1n)).record).toMatchObject({ goal: 'stol' });
  });
});
