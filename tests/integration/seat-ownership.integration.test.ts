import 'dotenv/config';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/modules/platform/db/client';
import {
  agentDesignations,
  agentSignals,
  clientTransactions,
  clients,
  deals,
  expenseCategories,
  moneyAccounts,
  dealStages,
  notifications,
  receipts,
  settings,
  telegramLinks,
  users,
} from '@/modules/platform/db/schema';
import { tashkentDay, tashkentMonth } from '@/modules/platform/time/tashkent';
import { answerBigCustomer, sweepBigCustomers } from '@/modules/wms/agent/big-customer';
import { SignalSettingError, setAgentOwnership } from '@/modules/wms/agent/signal-settings';
import { handClientInTx, handOverOnReceipt } from '@/modules/wms/staff/handover';
import { KpiError, kpiPayable, payKpi } from '@/modules/wms/staff/kpi-service';
import { ratingViewFor } from '@/modules/wms/staff/rating';
import { receiveStamped, removeStamped } from '../fixtures/stamped-cargo';
import { dropDrainKicksSince } from './drain-kicks';

/**
 * «AI mijozlari kimniki» (stage 5 P5, his 31 c) through the real tables: the same month of cargo read under the three
 * choices, the hand-over at a confirmed prixod, and the «Katta mijoz» question with its one tap.
 *
 * The cargo is October 2026 — a closed month his own KPI table (seeded at September 2026) covers: 10 m³ at 150 kg/m³
 * is ≤30 × ≤200 = $2 a cube = $20, written here as a literal.
 *
 * The four settings and the two topics are CONFIGURATION (#183): snapshotted, set per test, put back. Audited fixture
 * people are deactivated, never deleted.
 */
const SUFFIX = String(Date.now()).slice(-6);
const KICKS_FROM = new Date().toISOString();
const KEYS = ['agent_seat_user_id', 'agent_won_ownership', 'agent_seat_pay', 'agent_big_customer_m3_month', 'kpi_expense_category_id'] as const;
const TOPICS = ['handover_seller', 'big_customer', 'supervisor'] as const;
const OCTOBER = { from: '2026-10-01', to: '2026-11-01' };

const kept = new Map<string, { value: unknown } | null>();
let keptTopics: (typeof agentDesignations.$inferSelect)[] = [];
const people: string[] = [];
const madeClients: string[] = [];
const madeDeals: string[] = [];
const madeReceipts: string[] = [];
let seq = 0;
let seat = '';
let boss = '';
let ali = '';
let vali = '';
let octoberClient = '';
let octoberReceipt = '';
let kpiCategory = '';
let accountId = '';
const BOSS_CHAT = BigInt(`77${SUFFIX}1`);
const ALI_CHAT = BigInt(`77${SUFFIX}2`);

async function person(label: string): Promise<string> {
  seq += 1;
  const [u] = await db
    .insert(users)
    .values({ phone: `+99895${SUFFIX}${String(seq).padStart(2, '0')}`, fullName: `Egalik ${label} ${SUFFIX}`, passwordHash: 'x' })
    .returning({ id: users.id });
  people.push(u!.id);
  return u!.id;
}

async function clientOf(managerId: string | null): Promise<string> {
  seq += 1;
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `EG${SUFFIX}${seq}`, name: `Egalik mijoz ${seq}`, salesManagerId: managerId })
    .returning({ id: clients.id });
  madeClients.push(c!.id);
  return c!.id;
}

async function prixod(clientId: string, sellerId: string | null, m3: number, at: Date, dealId?: string): Promise<string> {
  const made = await receiveStamped({ clientId, actorId: boss, sellerId, m3, kg: m3 * 150, receivedAt: at, dealId });
  madeReceipts.push(made.receiptId);
  return made.receiptId;
}

async function set(key: (typeof KEYS)[number], value: unknown): Promise<void> {
  await db
    .insert(settings)
    .values({ key, value, updatedBy: null })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
}

async function topic(name: (typeof TOPICS)[number], userIds: string[]): Promise<void> {
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, name));
  if (userIds.length) {
    await db.insert(agentDesignations).values(userIds.map((userId, i) => ({ topic: name, userId, rank: i + 1 })));
  }
}

const sellerOf = async (clientId: string) =>
  (await db.select({ id: clients.salesManagerId }).from(clients).where(eq(clients.id, clientId)))[0]!.id;
const stampOf = async (receiptId: string) =>
  (await db.select({ id: receipts.salesManagerId }).from(receipts).where(eq(receipts.id, receiptId)))[0]!.id;
const told = async (userId: string) =>
  db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt));
const arrives = (receiptId: string) => handOverOnReceipt({ payload: { receiptId } });

const boss_ = () => ({ id: boss, roles: ['super_admin'] }) as unknown as Parameters<typeof setAgentOwnership>[0];

beforeAll(async () => {
  for (const key of KEYS) {
    const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
    kept.set(key, row ? { value: row.value } : null);
  }
  keptTopics = await db.select().from(agentDesignations).where(inArray(agentDesignations.topic, [...TOPICS]));

  boss = await person('rahbar');
  seat = await person('AI');
  ali = await person('Ali');
  vali = await person('Vali');
  await db.insert(telegramLinks).values([
    { userId: boss, status: 'linked', telegramChatId: BOSS_CHAT },
    { userId: ali, status: 'linked', telegramChatId: ALI_CHAT },
  ]);

  const [category] = await db
    .insert(expenseCategories)
    .values({ name: `Egalik KPI ${SUFFIX}`, cash: true })
    .returning({ id: expenseCategories.id });
  kpiCategory = category!.id;
  const [till] = await db
    .insert(moneyAccounts)
    .values({ name: `Egalik kassa ${SUFFIX}`, currency: 'USD' })
    .returning({ id: moneyAccounts.id });
  accountId = till!.id;

  octoberClient = await clientOf(seat);
  const [stage] = await db.select({ id: dealStages.id }).from(dealStages).where(eq(dealStages.kind, 'open')).limit(1);
  const [deal] = await db
    .insert(deals)
    .values({ code: `EG-${SUFFIX}`, clientId: octoberClient, stageId: stage!.id, title: 'Egalik', createdBy: boss })
    .returning({ id: deals.id });
  madeDeals.push(deal!.id);
  octoberReceipt = await prixod(octoberClient, seat, 10, new Date('2026-10-10T12:00:00+05:00'), deal!.id);
  for (const [type, txDate] of [
    ['charge', '2026-10-12'],
    ['payment', '2026-10-20'],
  ] as const) {
    await db.insert(clientTransactions).values({
      clientId: octoberClient,
      type,
      amount: '100.00',
      currency: 'USD',
      rateToUsd: '1',
      amountUsd: '100.00',
      txDate,
      note: 'egalik test',
      dealId: deal!.id,
      createdBy: boss,
    });
  }
});

beforeEach(async () => {
  await set('agent_seat_user_id', seat);
  await set('agent_won_ownership', 'seller');
  await set('agent_seat_pay', 'pay');
  await set('agent_big_customer_m3_month', 0);
  await set('kpi_expense_category_id', kpiCategory);
  await topic('handover_seller', []);
  await topic('big_customer', []);
  await topic('supervisor', [boss]);
});

afterAll(async () => {
  for (const [key, row] of kept) {
    if (row) await set(key as (typeof KEYS)[number], row.value);
    else await db.delete(settings).where(eq(settings.key, key));
  }
  await db.delete(agentDesignations).where(inArray(agentDesignations.topic, [...TOPICS]));
  if (keptTopics.length) await db.insert(agentDesignations).values(keptTopics);
  await db.delete(agentSignals).where(eq(agentSignals.managerUserId, seat));
  await db.delete(notifications).where(inArray(notifications.userId, people));
  await db.delete(clientTransactions).where(inArray(clientTransactions.clientId, madeClients));
  await removeStamped(madeReceipts);
  await db.delete(deals).where(inArray(deals.id, madeDeals));
  await db.update(clients).set({ active: false, salesManagerId: null }).where(inArray(clients.id, madeClients));
  await db.update(moneyAccounts).set({ active: false }).where(eq(moneyAccounts.id, accountId));
  await db.delete(expenseCategories).where(eq(expenseCategories.id, kpiCategory));
  await db.delete(telegramLinks).where(inArray(telegramLinks.userId, people));
  await db.update(users).set({ active: false }).where(inArray(users.id, people));
  await dropDrainKicksSince(KICKS_FROM);
});

const october = () =>
  ratingViewFor(
    {
      key: '2026-10-31',
      from: new Date(`${OCTOBER.from}T00:00:00+05:00`),
      to: new Date(`${OCTOBER.to}T00:00:00+05:00`),
    },
    { withHistory: false },
  );

/** What the payout door answers a posted form: a wrong amount, so a seller who MAY be paid reads «amount_moved». */
async function payRefusal(): Promise<string> {
  try {
    await payKpi(seat, { accountId, currency: 'USD', expenseDate: tashkentDay(), expectedUsd: 1 }, { actorId: boss });
  } catch (err) {
    return err instanceof KpiError ? err.code : 'other';
  }
  return 'paid';
}

describe('one month of the AI’s cargo under the three choices', () => {
  it('«seller»: it earns and ranks like anybody', async () => {
    expect((await kpiPayable(db, seat, '2026-11-08')).payableUsd).toBe(20);
    expect((await october()).standings.map((s) => s.userId)).toContain(seat);
  });

  it.each(['company', 'handover'])('«%s»: no place in the ranking, no pay; the cargo and its stamp stay', async (mode) => {
    await set('agent_won_ownership', mode);
    const { standings, view } = await october();
    expect(standings.map((s) => s.userId)).not.toContain(seat);
    expect(JSON.stringify(view)).toContain('"m3":10');
    expect(await payRefusal()).toBe('not_payable');
    expect(await stampOf(octoberReceipt)).toBe(seat);
  });

  it('«shown»: keeps its place and its counted $20, and the payout door refuses it', async () => {
    await set('agent_seat_pay', 'shown');
    expect((await october()).standings.map((s) => s.userId)).toContain(seat);
    expect((await kpiPayable(db, seat, '2026-11-08')).payableUsd).toBe(20);
    expect(await payRefusal()).toBe('not_payable');
  });

  it('a choice nobody ever stored, and a stored value that is none, read as today', async () => {
    await set('agent_won_ownership', 'whatever');
    expect((await october()).standings.map((s) => s.userId)).toContain(seat);
    expect(await payRefusal()).toBe('amount_moved');
  });
});

describe('the hand-over at a confirmed prixod', () => {
  it('moves nobody under the other two choices', async () => {
    await topic('handover_seller', [ali]);
    const c = await clientOf(seat);
    const r = await prixod(c, seat, 1, new Date());
    expect(await arrives(r)).toBe('off');
    await set('agent_won_ownership', 'company');
    expect(await arrives(r)).toBe('off');
    expect(await sellerOf(c)).toBe(seat);
  });

  it('gives the clients in turn, leaves the stamp with the AI, tells the new seller, and a replay moves nothing', async () => {
    await set('agent_won_ownership', 'handover');
    await topic('handover_seller', [ali, vali]);
    const c1 = await clientOf(seat);
    const c2 = await clientOf(seat);
    const r1 = await prixod(c1, seat, 1, new Date());
    const r2 = await prixod(c2, seat, 1, new Date());
    expect(await arrives(r1)).toBe('handed');
    expect(await arrives(r2)).toBe('handed');
    expect([await sellerOf(c1), await sellerOf(c2)]).toEqual([ali, vali]);
    expect(await stampOf(r1)).toBe(seat);
    expect(JSON.stringify((await told(ali))[0]!.payload)).toContain('endi sizniki');

    // Somebody gives him back to the AI; the same event drained again must not take him away.
    await db.update(clients).set({ salesManagerId: seat }).where(eq(clients.id, c1));
    expect(await arrives(r1)).toBe('already');
    expect(await sellerOf(c1)).toBe(seat);
  });

  it('never touches a client who is a person’s, whoever stamped the prixod', async () => {
    await set('agent_won_ownership', 'handover');
    await topic('handover_seller', [ali]);
    const c = await clientOf(vali);
    expect(await arrives(await prixod(c, seat, 1, new Date()))).toBe('not_seats');
    expect(await sellerOf(c)).toBe(vali);
    // The write itself is the compare-and-set: a person given the client between the read and the write keeps him.
    const answer = await db.transaction((tx) => handClientInTx(tx, { clientId: c, seatId: seat, toId: ali }, { actorId: null }));
    expect(answer.result).toBe('not_seats');
    expect(await sellerOf(c)).toBe(vali);
  });

  it('with nobody on the list the client stays with the AI, and the pair is told once', async () => {
    await set('agent_won_ownership', 'handover');
    const c = await clientOf(seat);
    const r = await prixod(c, seat, 1, new Date());
    const empties = async () => (await told(boss)).filter((n) => JSON.stringify(n.payload).includes('odam tanlanmagan')).length;
    // The key is one per day: a colleague run of today must not answer for this one.
    await db.delete(agentSignals).where(eq(agentSignals.dedupeKey, `handover_empty:${tashkentDay()}`));
    expect(await arrives(r)).toBe('nobody');
    expect(await arrives(r)).toBe('nobody');
    expect(await sellerOf(c)).toBe(seat);
    expect(await empties()).toBe(1);
  });
});

describe('«Katta mijoz»', () => {
  const signalOf = async (clientId: string) =>
    (
      await db
        .select()
        .from(agentSignals)
        .where(and(eq(agentSignals.topic, 'big_customer'), eq(agentSignals.clientId, clientId)))
    )[0];

  it('asks nobody while the number is 0', async () => {
    const c = await clientOf(seat);
    await prixod(c, seat, 40, new Date());
    expect(await sweepBigCustomers()).toBe(0);
    expect(await signalOf(c)).toBeUndefined();
  });

  it('asks once a month about a client over the number, not about a smaller one, and says no money', async () => {
    await set('agent_big_customer_m3_month', 30);
    await topic('big_customer', [ali]);
    const big = await clientOf(seat);
    const small = await clientOf(seat);
    await prixod(big, seat, 31, new Date());
    await prixod(small, seat, 29, new Date());
    await sweepBigCustomers();
    await sweepBigCustomers();
    const signal = await signalOf(big);
    expect(signal!.dedupeKey).toBe(`big_customer:${big}:${tashkentMonth()}`);
    expect(await signalOf(small)).toBeUndefined();
    const asked = (await told(boss)).filter((n) => (n.payload as { signalId?: string }).signalId === signal!.id);
    expect(asked).toHaveLength(1);
    const text = String((asked[0]!.payload as { text?: string }).text);
    expect(text).toContain('31 kub');
    expect(text).not.toMatch(/\$|USD/);
  });

  it('one tap hands him over; a second tap, a stranger and a «no» move nothing', async () => {
    await set('agent_big_customer_m3_month', 30);
    await topic('big_customer', [ali]);
    const yes = await clientOf(seat);
    const no = await clientOf(seat);
    const r = await prixod(yes, seat, 50, new Date());
    await prixod(no, seat, 50, new Date());
    await sweepBigCustomers();
    const q = (await signalOf(yes))!;

    // The receiver may not press for himself: the answer belongs to whoever speaks for the seat.
    expect((await answerBigCustomer(ALI_CHAT, q.id, true)).toast).toContain('huquqingizda emas');
    expect(await sellerOf(yes)).toBe(seat);

    expect((await answerBigCustomer(BOSS_CHAT, q.id, true)).toast).toContain('O‘tkazildi');
    expect(await sellerOf(yes)).toBe(ali);
    expect(await stampOf(r)).toBe(seat);
    expect((await answerBigCustomer(BOSS_CHAT, q.id, false)).toast).toContain('Allaqachon');

    const other = (await signalOf(no))!;
    expect((await answerBigCustomer(BOSS_CHAT, other.id, false)).toast).toContain('AIda qoldi');
    expect(await sellerOf(no)).toBe(seat);
  });

  it('is not given to somebody who has left since: the question stands', async () => {
    await set('agent_big_customer_m3_month', 30);
    await topic('big_customer', [vali]);
    const c = await clientOf(seat);
    await prixod(c, seat, 45, new Date());
    await sweepBigCustomers();
    const q = (await signalOf(c))!;
    await db.update(users).set({ active: false }).where(eq(users.id, vali));
    try {
      expect((await answerBigCustomer(BOSS_CHAT, q.id, true)).toast).toContain('kira olmaydi');
      expect(await sellerOf(c)).toBe(seat);
    } finally {
      await db.update(users).set({ active: true }).where(eq(users.id, vali));
    }
    expect((await answerBigCustomer(BOSS_CHAT, q.id, true)).toast).toContain('O‘tkazildi');
  });
});

describe('the settings door', () => {
  const save = (over: Partial<{ ownership: string; bigCustomerM3: string; pay: string }>, actor = boss_()) =>
    setAgentOwnership(actor, { ownership: 'company', bigCustomerM3: '30', pay: 'pay', ...over }, { actorId: boss });
  const code = async (run: Promise<unknown>) =>
    run.then(
      () => 'saved',
      (err) => (err instanceof SignalSettingError ? err.code : 'other'),
    );

  it('refuses a seller, an unknown choice and a number that is none, and writes nothing', async () => {
    const seller = { id: ali, roles: ['sales_manager'] } as unknown as Parameters<typeof setAgentOwnership>[0];
    expect(await code(save({}, seller))).toBe('forbidden');
    expect(await code(save({ ownership: 'x' }))).toBe('bad_ownership');
    expect(await code(save({ bigCustomerM3: 'NaN' }))).toBe('bad_big_customer');
    expect(await code(save({ bigCustomerM3: '-1' }))).toBe('bad_big_customer');
    const [row] = await db.select({ v: settings.value }).from(settings).where(eq(settings.key, 'agent_won_ownership'));
    expect(row!.v).toBe('seller');
  });

  it('saves what moved with one audit row, and says when nothing did', async () => {
    const rows = async () =>
      (await db.execute(sql`SELECT count(*)::int AS n FROM audit_log WHERE actor_id = ${boss}::uuid AND after ? 'agent_won_ownership'`))[0] as {
        n: number;
      };
    const before = (await rows()).n;
    expect(await save({})).toBe(true);
    expect((await rows()).n).toBe(before + 1);
    expect(await save({})).toBe(false);
    expect((await rows()).n).toBe(before + 1);
  });
});

describe('after the AI moved to another number', () => {
  it('the old number’s month reads as the machine’s still: not ranked, not payable, its clients handed on', async () => {
    const fresh = await person('AI yangi raqam');
    await db.execute(sql`INSERT INTO agent_accounts (manager_user_id, role, retired_at) VALUES (${seat}::uuid, 'retired', now())`);
    try {
      await set('agent_seat_user_id', fresh);
      expect(await payRefusal(), 'under «seller» nothing changes').toBe('amount_moved');
      await set('agent_won_ownership', 'company');
      const { standings, view } = await october();
      expect(standings.map((s) => s.userId)).not.toContain(seat);
      expect(JSON.stringify(view)).toContain('"m3":10');
      expect(await payRefusal()).toBe('not_payable');
      await set('agent_won_ownership', 'handover');
      await topic('handover_seller', [ali]);
      const c = await clientOf(seat);
      const r = await prixod(c, seat, 1, new Date());
      await arrives(r);
      expect(await sellerOf(c)).toBe(ali);
      expect(await stampOf(r)).toBe(seat);
    } finally {
      await db.execute(sql`DELETE FROM agent_accounts WHERE manager_user_id = ${seat}::uuid`);
    }
  });
});
