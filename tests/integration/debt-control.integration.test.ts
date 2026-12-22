import 'dotenv/config';
import { and, eq, inArray, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { v4 as uuidv4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  attachments,
  auditLog,
  boxes,
  clients,
  clientTransactions,
  dealStages,
  deals,
  handovers,
  issueApprovals,
  moneyAccounts,
  notifications,
  paymentPromises,
  roles,
  tasks,
  userRoles,
  userWarehouses,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { actorGrants, type ActorGrants } from '@/modules/platform/rbac/authorize';
import { addDays, tashkentDay } from '@/modules/platform/time/tashkent';
import { confirmReceipt } from '@/modules/wms/receipts/service';
import { issueCargo } from '@/modules/wms/issue/service';
import { returnIssued } from '@/modules/wms/issue/returns';
import { deferPayment } from '@/modules/wms/deals/service';
import { clientFeed } from '@/modules/wms/crm/feed';
import {
  debtReleases,
  releaseApprovers,
  releasePartsSql,
  wentOutOnDebtSql,
  type DebtReleaseFilter,
} from '@/modules/wms/debt/releases';
import {
  cancelPromise,
  clientPromises,
  PROMISE_TASK_TITLE,
  promisesDueBetween,
  recordPromise,
  sweepPromises,
} from '@/modules/wms/debt/promises';
import { promiseBrokenAt } from '@/modules/wms/debt/rules';
import { companyMoneySight } from '@/modules/wms/finance/scope';
import { cargoOf, issueBoxes } from '../fixtures/issue';

/**
 * Qarz nazorati (0114) against a real database: who may say WHEN a debt is due
 * (the owner's 2a — a seller his own clients, the admin and the accountant
 * everybody's), the register of what went out on debt and what came back,
 * and the payment promise judged by the ledger alone.
 *
 * Since 2026-12-22 (docs/YUK-BERISH.md, 1b) the counter asks nobody: no tick,
 * no reason, no permission request. What was released WITH one before that
 * day stays on the register, so those rows are written here straight into the
 * tables (`oldRelease`) — no door makes them any more — and every new release
 * goes through the real counter.
 *
 * Every audited fixture user is DEACTIVATED in cleanup, never deleted
 * (audit_log's FK); the warehouse is deactivated so later pickers do not
 * inherit it (#183); the promises, their tasks and their pings are removed.
 */

const STAMP = String(Date.now()).slice(-7);
let seq = 0;
const next = () => (seq += 1);

let whId: string;
let accountId: string;
const people: string[] = [];
const clientIds: string[] = [];

interface Person {
  id: string;
  name: string;
  /** What a session of theirs carries: the editable grants, the roles and the warehouses, read off the database. */
  actor: { id: string } & ActorGrants;
}
let S1: Person; // seller who owns C1
let S2: Person; // another seller
let W: Person; // warehouse manager standing at whId (holds the grant, reads no ledger)
let A: Person; // accountant
let OP: Person; // warehouse operator at whId — the keeper who hands cargo out

const ctx = (actorId: string) => ({ actorId, ip: null, userAgent: null });
const ALL: DebtReleaseFilter = { from: null, to: null, approverId: null, freeOnly: false, includeReturned: true };
const sight = companyMoneySight({ id: 'x', permissions: new Set(['finance.manage', 'finance.reports']) })!;

async function mkUser(role: string, label: string, warehouseIds: string[] = []): Promise<Person> {
  const n = next();
  const name = `Qarz ${label} ${STAMP}-${n}`;
  const [user] = await db
    .insert(users)
    .values({
      phone: `+99897${String(Number(STAMP) * 10 + n).slice(-7)}`,
      fullName: name,
      passwordHash: 'x',
      locale: 'uz',
      active: true,
    })
    .returning({ id: users.id });
  people.push(user!.id);
  const [r] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, role));
  await db.insert(userRoles).values({ userId: user!.id, roleId: r!.id });
  if (warehouseIds.length) {
    await db.insert(userWarehouses).values(warehouseIds.map((warehouseId) => ({ userId: user!.id, warehouseId })));
  }
  return { id: user!.id, name, actor: { id: user!.id, ...(await actorGrants(user!.id)) } };
}

async function mkClient(sellerId: string | null): Promise<{ id: string; code: string }> {
  const code = `QZ${STAMP}${next()}`.slice(0, 12);
  const [c] = await db
    .insert(clients)
    .values({ clientCode: code, name: `Qarz mijoz ${code}`, salesManagerId: sellerId })
    .returning({ id: clients.id });
  clientIds.push(c!.id);
  return { id: c!.id, code };
}

async function ledger(
  clientId: string,
  type: 'charge' | 'payment' | 'refund',
  usd: number,
  opts: { createdAt?: Date; dealId?: string; currency?: string; amount?: number; voided?: boolean } = {},
): Promise<string> {
  const [row] = await db
    .insert(clientTransactions)
    .values({
      clientId,
      type,
      amount: String(opts.amount ?? usd),
      currency: opts.currency ?? 'USD',
      rateToUsd: opts.amount ? String(usd / opts.amount) : '1',
      amountUsd: String(usd),
      txDate: tashkentDay(),
      dealId: opts.dealId ?? null,
      accountId: type === 'refund' ? accountId : null,
      createdBy: A.id,
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
      ...(opts.voided ? { voidedAt: new Date(), voidedBy: A.id, voidReason: 'test' } : {}),
    })
    .returning({ id: clientTransactions.id });
  return row!.id;
}

async function box(clientId: string): Promise<string> {
  const receiptId = uuidv4();
  const lotId = uuidv4();
  await db.insert(attachments).values({
    entityType: 'receipt_lot',
    entityId: lotId,
    kind: 'photo',
    storageKey: `qarztest/${lotId}`,
    fileName: 'x.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 1,
    uploadedBy: A.id,
  });
  await confirmReceipt(
    {
      receiptId,
      warehouseId: whId,
      clientId,
      unclaimedMarking: '',
      lots: [
        {
          id: lotId,
          productNameZh: '欠款货',
          boxCount: 1,
          dimsMode: 'uniform',
          boxLengthCm: 30,
          boxWidthCm: 30,
          boxHeightCm: 30,
          boxWeightKg: 5,
        },
      ],
      extraCosts: [],
    },
    ctx(A.id),
  );
  return (await db.select().from(boxes).where(eq(boxes.lotId, lotId)))[0]!.id;
}

/** One carton of this client's handed over at the counter by `by` — asked nothing, as the screen asks nothing. */
async function issue(clientId: string, by: Person, opts: { pressId?: string; boxIds?: string[] } = {}) {
  return issueBoxes(
    {
      pressId: opts.pressId,
      clientId,
      warehouseId: whId,
      boxIds: opts.boxIds ?? [await box(clientId)],
      personName: 'Qarzdor Vakili',
      personPhone: '+998901234567',
    },
    ctx(by.id),
  );
}

/**
 * A release from BEFORE 2026-12-22, as the retired counter left it: the row,
 * its stored figures and — for an approval — the request it spent. `usd` is
 * the debt somebody had to allow; `null` = older than 0114, which stored none.
 */
async function oldRelease(
  clientId: string,
  o: {
    kind: 'tick' | 'approval';
    /** Who allowed it: the ticker, or the person who decided the request. */
    by: Person;
    usd: number | null;
    /** The ticker's comment, or the request's reason (0126). */
    reason?: string;
    decisionNote?: string;
    deferrals?: { dealId: string; code: string; by: string | null; usd: number }[];
    /** On an approval: the debt it was ASKED about, when that is not `usd`. */
    askedUsd?: number;
  },
): Promise<string> {
  const deferred = (o.deferrals ?? []).reduce((sum, part) => sum + part.usd, 0);
  const [h] = await db
    .insert(handovers)
    .values({
      clientId,
      warehouseId: whId,
      kind: 'issued_to_client',
      personName: 'Eski oluvchi',
      personPhone: '+998900000000',
      debtOk: o.kind === 'tick',
      debtNote: o.kind === 'tick' ? (o.reason ?? null) : null,
      ...(o.usd === null
        ? {}
        : {
            owedUsd: (o.usd + deferred).toFixed(2),
            blockingUsd: o.usd.toFixed(2),
            deferredUsd: deferred.toFixed(2),
            deferrals: o.deferrals ?? null,
          }),
      // A tick is its own presser's; an approval was carried out by the keeper.
      createdBy: o.kind === 'tick' ? o.by.id : OP.id,
    })
    .returning({ id: handovers.id });
  if (o.kind === 'approval') {
    await db.insert(issueApprovals).values({
      clientId,
      warehouseId: whId,
      blockingDebtUsd: (o.askedUsd ?? o.usd ?? 0).toFixed(2),
      requestedBy: OP.id,
      requestNote: o.reason ?? null,
      status: 'consumed',
      decidedBy: o.by.id,
      decidedAt: new Date(),
      decisionNote: o.decisionNote ?? null,
      consumedHandoverId: h!.id,
      consumedAt: new Date(),
    });
  }
  return h!.id;
}

/** What the client's lenta says about one handover — «qarz bilan» and why. */
async function lenta(clientId: string, handoverId: string, money = true) {
  return (await clientFeed(clientId, { money })).find((item) => item.id === `hv-${handoverId}`)?.meta;
}

async function mkDeal(clientId: string): Promise<string> {
  const [stage] = await db.select({ id: dealStages.id }).from(dealStages).limit(1);
  const [deal] = await db
    .insert(deals)
    .values({ code: `QZD${STAMP}${next()}`, clientId, stageId: stage!.id, title: 'Qarz bitim', createdBy: A.id })
    .returning({ id: deals.id });
  return deal!.id;
}

const rowsFor = async (clientId: string, filter: DebtReleaseFilter = ALL) =>
  (await debtReleases(sight, filter)).rows.filter((row) => row.clientId === clientId);

beforeAll(async () => {
  const [wh] = await db
    .insert(warehouses)
    .values({
      code: `QZ${STAMP}`.slice(0, 8),
      name: `Qarz WH ${STAMP}`,
      country: 'UZ',
      type: 'origin',
      timezone: 'Asia/Tashkent',
      batchPrefix: `QZ${STAMP}`.slice(0, 8),
    })
    .returning({ id: warehouses.id });
  whId = wh!.id;
  S1 = await mkUser('sales_manager', 'S1');
  S2 = await mkUser('sales_manager', 'S2');
  W = await mkUser('warehouse_manager', 'W', [whId]);
  A = await mkUser('accountant', 'A');
  OP = await mkUser('warehouse_operator', 'OP', [whId]);
  const [till] = await db
    .insert(moneyAccounts)
    .values({ name: `Qarz kassa ${STAMP}`, currency: 'USD' })
    .returning({ id: moneyAccounts.id });
  accountId = till!.id;
});

afterAll(async () => {
  const promiseRows = await db
    .select({ taskId: paymentPromises.taskId })
    .from(paymentPromises)
    .where(inArray(paymentPromises.clientId, clientIds));
  await db.delete(paymentPromises).where(inArray(paymentPromises.clientId, clientIds));
  const taskIds = promiseRows.flatMap((row) => (row.taskId ? [row.taskId] : []));
  if (taskIds.length) await db.delete(tasks).where(inArray(tasks.id, taskIds));
  await db.delete(notifications).where(inArray(notifications.userId, people));
  await db.delete(notifications).where(
    and(eq(notifications.type, 'PaymentPromiseBroken'), sql`${notifications.payload}->>'text' LIKE ${`%QZ${STAMP}%`}`),
  );
  await db.delete(issueApprovals).where(inArray(issueApprovals.clientId, clientIds));
  await db.update(clients).set({ active: false }).where(inArray(clients.id, clientIds));
  await db.update(warehouses).set({ active: false }).where(eq(warehouses.id, whId));
  await db.update(moneyAccounts).set({ active: false }).where(eq(moneyAccounts.id, accountId));
  await db.update(users).set({ active: false }).where(inArray(users.id, people));
  await pgClient.end();
});

describe('who may say WHEN the money is due — a deal «muddat» (the owner’s 2a)', () => {
  const input = { reason: 'hammasi kelganda', untilAllArrived: true };

  it('the client’s own seller; not a colleague, and not the warehouse manager who holds the grant and reads no ledger', async () => {
    // W is the person the rule must refuse: the grant is on his role, so a
    // door that asked the grant alone would let him in.
    expect(W.actor.permissions.has('finance.debt_override')).toBe(true);
    const c1 = await mkClient(S1.id);
    const dealId = await mkDeal(c1.id);
    await expect(deferPayment(dealId, input, ctx(S2.id), S2.actor)).rejects.toThrow('not_your_client');
    await expect(deferPayment(dealId, input, ctx(W.id), W.actor)).rejects.toThrow('not_your_client');
    await deferPayment(dealId, input, ctx(S1.id), S1.actor);
    const [row] = await db.select().from(deals).where(eq(deals.id, dealId));
    expect(row!.deferredBy).toBe(S1.id);
  });

  it('a client nobody owns: the accountant, never a seller', async () => {
    const lone = await mkClient(null);
    const dealId = await mkDeal(lone.id);
    await expect(deferPayment(dealId, input, ctx(S1.id), S1.actor)).rejects.toThrow('not_your_client');
    await deferPayment(dealId, input, ctx(A.id), A.actor);
    const [row] = await db.select().from(deals).where(eq(deals.id, dealId));
    expect(row!.deferredBy).toBe(A.id);
  });
});

describe('the counter asks nobody (2026-12-22, 1b) — it writes down what was owed', () => {
  it('a keeper hands a debtor his cargo: the figures are stored and audited, the register and the lenta say it, nobody is told', async () => {
    // The person at the counter holds no money grant at all: before the round
    // this very press answered «debt_block» and sent him to ask.
    expect([...OP.actor.permissions].filter((code) => code.startsWith('finance.'))).toEqual([]);
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 80);
    const done = await issue(c.id, OP);

    expect(done).toMatchObject({
      kind: 'issued_to_client',
      owedUsd: '80.00',
      blockingUsd: '80.00',
      deferredUsd: '0.00',
      deferrals: null,
      debtOk: false,
      debtNote: null,
    });
    const [audit] = await db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(and(eq(auditLog.entityType, 'handover'), eq(auditLog.entityId, done.id)));
    expect(audit!.after).toEqual({
      clientId: c.id,
      boxCount: 1,
      personName: 'Qarzdor Vakili',
      debt: { owedUsd: 80, blockingUsd: 80, deferredUsd: 0 },
    });

    // «Taqiqsiz»: nobody allowed it, so the row names who GAVE it and carries
    // no reason — an approver invented here would put a release on the record
    // of somebody who was never asked.
    expect(await rowsFor(c.id)).toEqual([
      expect.objectContaining({
        kind: 'free',
        approverId: null,
        approverName: null,
        gaveByName: OP.name,
        debtUsd: 80,
        leftUsd: 80,
        legacy: false,
        reason: null,
        decisionNote: null,
      }),
    ]);
    expect(await lenta(c.id, done.id)).toMatchObject({ debtOverride: true, debtNote: null, gone: false });
    // «Went out on debt» says the client OWED: money, so it rides the
    // ledger's door (4a) — a lenta reader without it gets the handover alone.
    expect(await lenta(c.id, done.id, false)).toMatchObject({ debtOverride: false, debtNote: null });

    // «Xabar ham kelmasin»: not the owner, not the accountant, not the seller.
    const told = await db
      .select({ type: notifications.type })
      .from(notifications)
      .where(sql`${notifications.payload}::text LIKE ${`%${c.code}%`} OR ${notifications.payload}::text LIKE ${`%${done.id}%`}`);
    expect(told).toEqual([]);
  });

  it('a client who owes nothing leaves no debt behind: no figure in the audit, no row, no mark', async () => {
    const c = await mkClient(S1.id);
    const done = await issue(c.id, OP);
    expect(done).toMatchObject({ owedUsd: '0.00', blockingUsd: '0.00', deferredUsd: '0.00', deferrals: null });
    const [audit] = await db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(and(eq(auditLog.entityType, 'handover'), eq(auditLog.entityId, done.id)));
    expect(audit!.after).not.toHaveProperty('debt');
    expect(await rowsFor(c.id)).toEqual([]);
    expect(await lenta(c.id, done.id)).toMatchObject({ debtOverride: false });
  });

  it('a press sent twice is ONE release, at the debt of the first sending', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 80);
    const pressId = uuidv4();
    const boxIds = [await box(c.id)];
    const first = await issue(c.id, OP, { pressId, boxIds });
    // A price typed between the two sendings: the stored figure is what he
    // owed when the cargo left, never recomputed.
    await ledger(c.id, 'charge', 40);
    const again = await issue(c.id, OP, { pressId, boxIds });
    expect(again.id).toBe(first.id);
    expect(again.blockingUsd).toBe('80.00');
    const rows = await rowsFor(c.id);
    expect(rows.map((row) => [row.handoverId, row.debtUsd, row.currentDebtUsd])).toEqual([[first.id, 80, 120]]);
  });

  it('one press for two codes of one person: each code’s handover carries its OWN debt', async () => {
    const owing = await mkClient(S1.id);
    const clean = await mkClient(S1.id);
    await ledger(owing.id, 'charge', 100);
    const parts = await Promise.all(
      [owing, clean].map(async (c) =>
        cargoOf({ clientId: c.id, warehouseId: whId, boxIds: [await box(c.id)] }),
      ),
    );
    const result = await issueCargo(
      { ...parts[0]!, party: [owing.id, clean.id], groups: parts.flatMap((part) => part.groups) },
      ctx(OP.id),
    );
    expect(result).toMatchObject({ boxes: 2, replay: false });
    const stored = await db.select().from(handovers).where(inArray(handovers.id, result.groups.map((g) => g.handoverId)));
    expect(new Map(stored.map((row) => [row.clientId, row.blockingUsd]))).toEqual(
      new Map([
        [owing.id, '100.00'],
        [clean.id, '0.00'],
      ]),
    );
    expect((await rowsFor(owing.id)).map((row) => row.debtUsd)).toEqual([100]);
    expect(await rowsFor(clean.id)).toEqual([]);
  });

  it('a permission granted before the round and never spent is not spent now: the release is «taqiqsiz», not «ruxsat bilan»', async () => {
    // Deploy morning: /approvals is gone, its decided rows are still in the table.
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 60);
    const [live] = await db
      .insert(issueApprovals)
      .values({
        clientId: c.id,
        warehouseId: whId,
        blockingDebtUsd: '60.00',
        requestedBy: OP.id,
        requestNote: 'eski so‘rov',
        status: 'approved',
        decidedBy: S1.id,
        decidedAt: new Date(),
        expiresAt: new Date(Date.now() + 3_600_000),
      })
      .returning({ id: issueApprovals.id });
    await issue(c.id, OP);
    expect(await rowsFor(c.id)).toEqual([expect.objectContaining({ kind: 'free', approverId: null, reason: null })]);
    const [row] = await db.select().from(issueApprovals).where(eq(issueApprovals.id, live!.id));
    expect(row).toMatchObject({ status: 'approved', consumedHandoverId: null });
  });

  it('the CHECK stands for the rows it was written for: a reason never rides a handover nobody ticked, and is never blank', async () => {
    const c = await mkClient(null);
    const insert = (debtOk: boolean, debtNote: string) =>
      db.insert(handovers).values({
        clientId: c.id,
        warehouseId: whId,
        kind: 'issued_to_client',
        personName: 'Tekshiruv',
        personPhone: '+998900000000',
        debtOk,
        debtNote,
        createdBy: A.id,
      });
    const broken = { code: '23514', constraint_name: 'handovers_debt_note_check' };
    await expect(insert(false, 'x')).rejects.toMatchObject(broken);
    await expect(insert(true, '  ')).rejects.toMatchObject(broken);
    await expect(insert(true, 'x'.repeat(501))).rejects.toMatchObject(broken);
  });
});

describe('«Qarzga berilgan yuklar» — the register', () => {
  it('names who allowed each kind of release, leaves out what opened nothing, and the lenta agrees', async () => {
    // ✋ a tick by the accountant, from before the round.
    const tickClient = await mkClient(S1.id);
    await ledger(tickClient.id, 'charge', 120);
    const tick = await oldRelease(tickClient.id, { kind: 'tick', by: A, usd: 120, reason: 'debt-control izoh' });

    // ✅ an approval decided by the seller and carried out by the warehouse, likewise.
    const apprClient = await mkClient(S1.id);
    await ledger(apprClient.id, 'charge', 70);
    const appr = await oldRelease(apprClient.id, { kind: 'approval', by: S1, usd: 70, reason: 'qarz so‘rov' });

    // ⏳ a muddat granted by the seller: he still says WHEN the money is due.
    const defClient = await mkClient(S1.id);
    const dealId = await mkDeal(defClient.id);
    await ledger(defClient.id, 'charge', 90, { dealId });
    await deferPayment(dealId, { reason: 'kutamiz', untilAllArrived: true }, ctx(S1.id), S1.actor);
    const def = await issue(defClient.id, OP);

    // «Taqiqsiz» — today's counter.
    const freeClient = await mkClient(S1.id);
    await ledger(freeClient.id, 'charge', 55);
    const free = await issue(freeClient.id, OP);

    // An old tick posted over NO debt (the judge's #4) and a plain paid-up handover.
    const zeroClient = await mkClient(S1.id);
    const zeroTick = await oldRelease(zeroClient.id, { kind: 'tick', by: A, usd: 0 });
    const zero = await issue(zeroClient.id, OP);

    const [t] = await rowsFor(tickClient.id);
    expect(t).toMatchObject({ kind: 'tick', approverId: A.id, gaveByName: null, debtUsd: 120, legacy: false });
    const [a] = await rowsFor(apprClient.id);
    expect(a).toMatchObject({ kind: 'approval', approverId: S1.id, gaveByName: OP.name, debtUsd: 70 });
    // The muddat covers the whole balance, so there is no «taqiqsiz» part beside it.
    expect(await rowsFor(defClient.id)).toEqual([
      expect.objectContaining({ kind: 'deferral', approverId: S1.id, approverName: S1.name, debtUsd: 90 }),
    ]);
    const [f] = await rowsFor(freeClient.id);
    expect(f).toMatchObject({ kind: 'free', approverId: null, gaveByName: OP.name, debtUsd: 55 });
    expect(await rowsFor(zeroClient.id)).toEqual([]);

    // The stored figures are the counter's own.
    expect(def.blockingUsd).toBe('0.00');
    expect(def.deferredUsd).toBe('90.00');
    expect(def.deferrals).toEqual([{ dealId, code: expect.any(String), by: S1.id, usd: 90 }]);

    // The client's lenta marks the SAME releases (#513): the ⏳ muddat release
    // too (the kind a seller controls), the tick over nothing does not.
    const mark = async (clientId: string, handoverId: string, money = true) =>
      (await lenta(clientId, handoverId, money))?.debtOverride;
    expect(await mark(tickClient.id, tick)).toBe(true);
    expect(await mark(apprClient.id, appr)).toBe(true);
    expect(await mark(defClient.id, def.id)).toBe(true);
    expect(await mark(freeClient.id, free.id)).toBe(true);
    expect(await mark(zeroClient.id, zeroTick)).toBe(false);
    expect(await mark(zeroClient.id, zero.id)).toBe(false);
    // «Went out on debt» says the client OWED: money, so it rides the
    // ledger's door (4a) — a lenta reader without it gets the handover alone.
    expect(await mark(tickClient.id, tick, false)).toBe(false);
    expect(await mark(defClient.id, def.id, false)).toBe(false);

    // And as SETS, over every handover of these five clients: the handovers
    // the register lists are exactly the ones the lenta's rule marks.
    const mine = [tickClient.id, apprClient.id, defClient.id, freeClient.id, zeroClient.id];
    const listed = new Set(
      (await debtReleases(sight, ALL)).rows.filter((row) => mine.includes(row.clientId)).map((row) => row.handoverId),
    );
    const marked = await db.execute<{ id: string }>(sql`
      SELECT h.id FROM handovers h
       WHERE h.client_id IN (${sql.join(
         mine.map((id) => sql`${id}::uuid`),
         sql`, `,
       )}) AND h.kind = 'issued_to_client' AND ${wentOutOnDebtSql('h')}`);
    expect([...listed].sort()).toEqual([...marked].map((row) => row.id).sort());
    expect([...listed].sort()).toEqual([tick, appr, def.id, free.id].sort());

    // The «kim» picker offers people who ALLOWED one. Giving is not allowing:
    // the keeper handed four of these out and is on nobody's list.
    const picker = (await releaseApprovers(sight)).map((person) => person.id);
    expect(picker).toEqual(expect.arrayContaining([A.id, S1.id]));
    expect(picker).not.toContain(OP.id);
  });

  it('WHY an old release was allowed stays readable: the ticker’s comment, the request’s reason and the decider’s note', async () => {
    const ticked = await mkClient(S1.id);
    await ledger(ticked.id, 'charge', 80);
    const tick = await oldRelease(ticked.id, { kind: 'tick', by: W, usd: 80, reason: 'ertaga to‘laydi' });
    expect(await rowsFor(ticked.id)).toEqual([
      expect.objectContaining({ kind: 'tick', approverId: W.id, reason: 'ertaga to‘laydi', decisionNote: null }),
    ]);
    expect((await lenta(ticked.id, tick))!.debtNote).toBe('ertaga to‘laydi');
    // The reason names the client's debt: it rides the ledger's door (4a).
    expect((await lenta(ticked.id, tick, false))!.debtNote).toBeNull();

    // The bot's one-tap «Ruxsat» wrote its constant as a DECISION note, never
    // as the reason — the reason is what the counter asked with.
    const asked = await mkClient(null);
    await ledger(asked.id, 'charge', 40);
    const appr = await oldRelease(asked.id, {
      kind: 'approval',
      by: A,
      usd: 40,
      reason: 'mijoz kafil',
      decisionNote: 'Telegram bot orqali',
    });
    expect(await rowsFor(asked.id)).toEqual([
      expect.objectContaining({
        kind: 'approval',
        approverId: A.id,
        reason: 'mijoz kafil',
        decisionNote: 'Telegram bot orqali',
      }),
    ]);
    expect((await lenta(asked.id, appr))!.debtNote).toBe('mijoz kafil');

    // Asked over a $100 debt and spent for its PRICE half after he paid: the
    // counter stored $0, nothing went out on debt — no row and no reason.
    const paid = await mkClient(null);
    const priceHalf = await oldRelease(paid.id, { kind: 'approval', by: A, usd: 0, askedUsd: 100, reason: 'narxi yo‘q' });
    expect(await rowsFor(paid.id)).toEqual([]);
    expect(await lenta(paid.id, priceHalf)).toMatchObject({ debtOverride: false, debtNote: null });
  });

  it('cargo brought back WHOLE never went out on debt: it leaves the register and the lenta’s mark; a part brought back does not', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 100);
    const boxIds = [await box(c.id), await box(c.id)];
    const lots = await db.select({ id: boxes.id, lotId: boxes.lotId }).from(boxes).where(inArray(boxes.id, boxIds));
    const done = await issue(c.id, OP, { boxIds });
    const bringBack = (lotId: string) =>
      returnIssued(
        { handoverId: done.id, reason: 'adashib berildi', lines: [{ lotId, truckId: null, n: 1, seen: 1 }] },
        ctx(OP.id),
        OP.actor,
        // The day of the handover, whatever minute this file runs at.
        done.createdAt,
      );

    await bringBack(lots[0]!.lotId);
    // One of the two is still with him, and so is the debt it left under.
    expect((await rowsFor(c.id)).map((row) => [row.kind, row.debtUsd])).toEqual([['free', 100]]);
    expect(await lenta(c.id, done.id)).toMatchObject({ debtOverride: true, gone: false });

    await bringBack(lots[1]!.lotId);
    expect(await rowsFor(c.id)).toEqual([]);
    expect(await lenta(c.id, done.id)).toMatchObject({ debtOverride: false, gone: true });

    // The ⏳ kind asks the same question: a muddat release brought back.
    const d = await mkClient(S1.id);
    const dealId = await mkDeal(d.id);
    await ledger(d.id, 'charge', 90, { dealId });
    await deferPayment(dealId, { reason: 'kutamiz', untilAllArrived: true }, ctx(S1.id), S1.actor);
    const boxId = await box(d.id);
    const [carton] = await db.select({ lotId: boxes.lotId }).from(boxes).where(eq(boxes.id, boxId));
    const later = await issue(d.id, OP, { boxIds: [boxId] });
    expect((await rowsFor(d.id)).map((row) => row.kind)).toEqual(['deferral']);
    await returnIssued(
      { handoverId: later.id, reason: 'adashib berildi', lines: [{ lotId: carton!.lotId, truckId: null, n: 1, seen: 1 }] },
      ctx(OP.id),
      OP.actor,
      later.createdAt,
    );
    expect(await rowsFor(d.id)).toEqual([]);
    expect(await lenta(d.id, later.id)).toMatchObject({ debtOverride: false, gone: true });
  });

  it('«keyin to‘landi» counts money after the release — net of refunds, never a voided row or one before', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 200);
    await ledger(c.id, 'payment', 5, { createdAt: new Date(Date.now() - 3_600_000) }); // before
    await issue(c.id, OP);
    const later = (s: number) => new Date(Date.now() + s * 1000);
    await ledger(c.id, 'payment', 60, { createdAt: later(1) });
    await ledger(c.id, 'payment', 999, { createdAt: later(2), voided: true });
    await ledger(c.id, 'refund', 10, { createdAt: later(3) });
    const [row] = await rowsFor(c.id);
    expect(row!.debtUsd).toBe(195);
    expect(row!.paidSinceUsd).toBe(50);
    expect(row!.returnedUsd).toBe(50);
    expect(row!.leftUsd).toBe(145);
    expect(row!.currentDebtUsd).toBe(145);
    // Raw SQL hands a timestamptz back as TEXT (#923): the row must carry a
    // Date that formats, or the page throws FORMATTING_ERROR per row.
    expect(row!.createdAt).toBeInstanceOf(Date);
    expect(() => new Intl.DateTimeFormat('uz', { timeZone: 'Asia/Tashkent' }).format(row!.createdAt)).not.toThrow();
  });

  it('«qaytmagan» never outlives the debt: a charge voided after the release takes it away', async () => {
    const c = await mkClient(S1.id);
    const charge = await ledger(c.id, 'charge', 100);
    await issue(c.id, OP);
    await db
      .update(clientTransactions)
      .set({ voidedAt: new Date(), voidedBy: A.id, voidReason: 'xato narx' })
      .where(eq(clientTransactions.id, charge));
    const [row] = await rowsFor(c.id);
    expect(row).toMatchObject({ debtUsd: 100, paidSinceUsd: 0, leftUsd: 0, currentDebtUsd: 0 });
    expect(await rowsFor(c.id, { ...ALL, includeReturned: false })).toEqual([]);
  });

  it('per-person totals count each client’s LATEST release once — in SQL, whatever the list cap', async () => {
    // A person of his own, so the totals are this test's and nobody else's.
    const solo = await mkUser('accountant', 'Solo');
    const twice = await mkClient(null);
    await ledger(twice.id, 'charge', 100);
    await oldRelease(twice.id, { kind: 'tick', by: solo, usd: 100 });
    await ledger(twice.id, 'charge', 50);
    await oldRelease(twice.id, { kind: 'tick', by: solo, usd: 150 });
    const once = await mkClient(null);
    await ledger(once.id, 'charge', 30);
    await oldRelease(once.id, { kind: 'tick', by: solo, usd: 30 });

    const filter = { ...ALL, approverId: solo.id };
    const expected = [
      {
        free: false,
        approverId: solo.id,
        approverName: solo.name,
        releases: 3,
        clients: 2,
        // 100 then 150 is ONE client owing 150, not 250 — plus the other's 30.
        debtUsd: 180,
        returnedUsd: 0,
        leftUsd: 180,
        unknown: 0,
      },
    ];
    const whole = await debtReleases(sight, filter);
    expect(whole.totals).toEqual(expected);
    expect(whole.total).toBe(3);
    // The list stops at its cap; the totals do not (the judge's #5).
    const capped = await debtReleases(sight, filter, 1);
    expect(capped.rows).toHaveLength(1);
    expect(capped.total).toBe(3);
    expect(capped.totals).toEqual(expected);
  });

  it('«taqiqsiz» is a line of its own: every free release under nobody’s name, each client once, never mixed with a muddat whose granter is unknown', async () => {
    // A day no other handover in the database has, so the totals — which are
    // the company's — are this test's alone. Everything paid since is later.
    // The rows go back to their own day in the `finally`, or the next run on
    // this database would find this one's under its «private» day.
    const DAY = '1651-03-10';
    const moved: { id: string; createdAt: Date }[] = [];
    const onTheDay = async (handoverId: string) => {
      const [row] = await db.select({ createdAt: handovers.createdAt }).from(handovers).where(eq(handovers.id, handoverId));
      moved.push({ id: handoverId, createdAt: row!.createdAt });
      await db
        .update(handovers)
        .set({ createdAt: new Date(`${DAY}T06:${String(moved.length).padStart(2, '0')}:00Z`) })
        .where(eq(handovers.id, handoverId));
    };
    try {
      const twice = await mkClient(null);
      await ledger(twice.id, 'charge', 100);
      await onTheDay((await issue(twice.id, OP)).id);
      await ledger(twice.id, 'charge', 50);
      // Given by somebody else: «who gave it» does not split the line.
      await onTheDay((await issue(twice.id, W)).id);
      const once = await mkClient(null);
      await ledger(once.id, 'charge', 30);
      await onTheDay((await issue(once.id, OP)).id);
      const ticked = await mkClient(null);
      await ledger(ticked.id, 'charge', 70);
      await onTheDay(await oldRelease(ticked.id, { kind: 'tick', by: A, usd: 70 }));
      // One handover, two parts with no name on either: $40 nobody was asked
      // about, and $25 a muddat excuses whose granter was never recorded.
      const both = await mkClient(null);
      const dealId = await mkDeal(both.id);
      await ledger(both.id, 'charge', 40);
      await ledger(both.id, 'charge', 25, { dealId });
      await deferPayment(dealId, { reason: 'kutamiz', untilAllArrived: true }, ctx(A.id), A.actor);
      await db.update(deals).set({ deferredBy: null }).where(eq(deals.id, dealId));
      await onTheDay((await issue(both.id, OP)).id);
      await ledger(twice.id, 'payment', 60);

      const day = { ...ALL, from: DAY, to: DAY };
      const freeLine = {
        free: true,
        approverId: null,
        approverName: null,
        releases: 4,
        clients: 3,
        // 150 (the latest of two) + 30 + 40; the $60 since came off the 150.
        debtUsd: 220,
        returnedUsd: 60,
        leftUsd: 160,
        unknown: 0,
      };
      const whole = await debtReleases(sight, day);
      expect(whole.totals).toEqual([
        freeLine,
        expect.objectContaining({ free: false, approverId: A.id, releases: 1, clients: 1, debtUsd: 70, leftUsd: 70 }),
        expect.objectContaining({ free: false, approverId: null, approverName: null, releases: 1, clients: 1, debtUsd: 25, leftUsd: 25 }),
      ]);
      expect(whole.total).toBe(6);

      // `?kim=taqiqsiz`: those four and nothing else.
      const free = await debtReleases(sight, { ...day, freeOnly: true });
      expect(free.totals).toEqual([freeLine]);
      expect(free.rows.map((row) => [row.kind, row.clientId, row.gaveByName])).toEqual([
        ['free', both.id, OP.name],
        ['free', once.id, OP.name],
        ['free', twice.id, W.name],
        ['free', twice.id, OP.name],
      ]);
      // …and no keeper's name filters them: he allowed nothing.
      expect(await debtReleases(sight, { ...day, approverId: OP.id })).toEqual({ rows: [], total: 0, totals: [] });
    } finally {
      for (const row of moved) {
        await db.update(handovers).set({ createdAt: row.createdAt }).where(eq(handovers.id, row.id));
      }
    }
  });

  it('older handovers: the tick is listed with no figure, a debt approval with its snapshot, a price-only approval never', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 300);
    const oldTick = await oldRelease(c.id, { kind: 'tick', by: W, usd: null });
    const oldAppr = await oldRelease(c.id, { kind: 'approval', by: A, usd: null, askedUsd: 140 });
    // Asked about cartons with no price: no debt in it, so no release on debt.
    const priceOnly = await oldRelease(c.id, { kind: 'approval', by: A, usd: null, askedUsd: 0 });

    const rows = await rowsFor(c.id);
    const byId = new Map(rows.map((row) => [row.handoverId, row]));
    expect(byId.get(oldTick)).toMatchObject({ kind: 'tick', debtUsd: null, legacy: false, approverId: W.id });
    expect(byId.get(oldAppr)).toMatchObject({ kind: 'approval', debtUsd: 140, legacy: true, approverId: A.id });
    expect(byId.has(priceOnly)).toBe(false);
  });

  it('a release of two parts by ONE person is one release and its whole money (the reviewer: the last part alone was summed)', async () => {
    // A seller of his own, so the totals are this test's and nobody else's.
    const seller = await mkUser('sales_manager', 'Ikki');
    const c = await mkClient(seller.id);
    const jobA = await mkDeal(c.id);
    const jobB = await mkDeal(c.id);
    const chargeA = await ledger(c.id, 'charge', 300, { dealId: jobA });
    await ledger(c.id, 'charge', 200, { dealId: jobB });
    const input = { reason: 'hammasi kelganda', untilAllArrived: true };
    await deferPayment(jobA, input, ctx(seller.id), seller.actor);
    await deferPayment(jobB, input, ctx(seller.id), seller.actor);
    // Both jobs are deferred, so the whole debt is the muddat's — two parts of one release.
    await issue(c.id, OP);

    const { rows, total, totals } = await debtReleases(sight, { ...ALL, approverId: seller.id });
    expect(rows.map((row) => [row.kind, row.debtUsd])).toEqual([
      ['deferral', 300],
      ['deferral', 200],
    ]);
    expect(total).toBe(2);
    expect(totals).toEqual([
      {
        free: false,
        approverId: seller.id,
        approverName: seller.name,
        releases: 1,
        clients: 1,
        debtUsd: 500,
        returnedUsd: 0,
        leftUsd: 500,
        unknown: 0,
      },
    ]);

    // The first job's price was a mistake and is voided: he owes $200 today.
    // Each part is capped at that on its own ($200 + $200), and so is their
    // sum — «qaytmagan» never outlives the debt it counts.
    await db
      .update(clientTransactions)
      .set({ voidedAt: new Date(), voidedBy: A.id, voidReason: 'xato narx' })
      .where(eq(clientTransactions.id, chargeA));
    const after = await debtReleases(sight, { ...ALL, approverId: seller.id });
    expect(after.rows.map((row) => row.leftUsd)).toEqual([200, 200]);
    expect(after.totals).toEqual([expect.objectContaining({ releases: 1, debtUsd: 500, leftUsd: 200 })]);
  });

  it('a tick over a muddat the same person granted: one release, both parts, the money since shared between them', async () => {
    const acc = await mkUser('accountant', 'Ikkalasi');
    const c = await mkClient(null);
    const dealId = await mkDeal(c.id);
    await ledger(c.id, 'charge', 400);
    await ledger(c.id, 'charge', 600, { dealId });
    await oldRelease(c.id, {
      kind: 'tick',
      by: acc,
      usd: 400,
      deferrals: [{ dealId, code: 'QZD-BIR', by: acc.id, usd: 600 }],
    });
    await ledger(c.id, 'payment', 500, { createdAt: new Date(Date.now() + 1000) });

    const { rows, totals } = await debtReleases(sight, { ...ALL, approverId: acc.id });
    // Each part's «qaytdi» is ITS share — debt − qaytdi = qaytmagan on every
    // line (the page used to print the handover's whole $500 on both).
    expect(rows.map((row) => [row.kind, row.debtUsd, row.returnedUsd, row.leftUsd])).toEqual([
      ['tick', 400, 400, 0],
      ['deferral', 600, 100, 500],
    ]);
    expect(totals).toEqual([
      {
        free: false,
        approverId: acc.id,
        approverName: acc.name,
        releases: 1,
        clients: 1,
        debtUsd: 1000,
        returnedUsd: 500,
        leftUsd: 500,
        unknown: 0,
      },
    ]);
    // By default only money still out: the gate part is back, the release is
    // still ONE release with $500 out.
    const open = await debtReleases(sight, { ...ALL, approverId: acc.id, includeReturned: false });
    expect(open.rows.map((row) => row.kind)).toEqual(['deferral']);
    expect(open.totals).toEqual([expect.objectContaining({ releases: 1, clients: 1, debtUsd: 1000, leftUsd: 500 })]);
  });

  it('the register reads its partial index — the handovers written from 0114 on are never a full scan (#934)', async () => {
    type Node = { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; Plans?: Node[] };
    const plan = await db.transaction(async (tx) => {
      // Refused seq scans cost 1e10, so a scan the planner cannot avoid is
      // one no index could serve at all — what the statement's own text
      // proves, never what a small table happened to make cheap.
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      return tx.execute<{ 'QUERY PLAN': unknown }>(sql`EXPLAIN (FORMAT JSON) ${releasePartsSql()}`);
    });
    const raw = plan[0]!['QUERY PLAN'];
    const root = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { Plan: Node }[];
    const nodes: Node[] = [];
    const walk = (node: Node) => {
      nodes.push(node);
      node.Plans?.forEach(walk);
    };
    walk(root[0]!.Plan);
    // The gate branch AND the deferrals branch — both grow with every handover.
    expect(nodes.filter((node) => node['Index Name'] === 'handovers_debt_release_idx').length).toBeGreaterThanOrEqual(2);
    // At most the older ticks: a fixed set, and no index of their own (stated).
    const scans = nodes.filter((node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'handovers');
    expect(scans.length).toBeLessThanOrEqual(1);
  });

  it('money paid since repays the overdue part first, then the deferred job', async () => {
    const c = await mkClient(S1.id);
    const dealId = await mkDeal(c.id);
    await ledger(c.id, 'charge', 400);
    await ledger(c.id, 'charge', 600, { dealId });
    await deferPayment(dealId, { reason: 'kutamiz', untilAllArrived: true }, ctx(S1.id), S1.actor);
    await issue(c.id, OP);
    await ledger(c.id, 'payment', 500, { createdAt: new Date(Date.now() + 1000) });
    const rows = await rowsFor(c.id);
    // The part no muddat excused went out «taqiqsiz»; the seller's name stands
    // beside HIS part alone.
    const overdue = rows.find((row) => row.kind === 'free')!;
    const muddat = rows.find((row) => row.kind === 'deferral')!;
    expect(rows).toHaveLength(2);
    expect(overdue).toMatchObject({ approverId: null, gaveByName: OP.name, debtUsd: 400, deferredUsd: 600, returnedUsd: 400, leftUsd: 0 });
    expect(muddat).toMatchObject({ approverId: S1.id, debtUsd: 600, returnedUsd: 100, leftUsd: 500 });
    // By default only money still out is listed.
    const open = await rowsFor(c.id, { ...ALL, includeReturned: false });
    expect(open.map((row) => row.kind)).toEqual(['deferral']);
  });
});

describe('to‘lov va’dasi', () => {
  const today = () => tashkentDay();

  it('the seller promises for his own client; the call is a TASK and the booked call stays; the refusals are words', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 300);
    await db.update(clients).set({ nextActionAt: addDays(today(), 30), nextActionNote: 'Guangzhou narxi' }).where(eq(clients.id, c.id));

    await expect(
      recordPromise({ clientId: c.id, amountUsd: 100, dueOn: today() }, ctx(S2.id), S2.actor),
    ).rejects.toThrow('not_your_client');
    await expect(
      recordPromise({ clientId: c.id, amountUsd: 100, dueOn: today() }, ctx(W.id), W.actor),
    ).rejects.toThrow('not_your_client');
    await expect(
      recordPromise({ clientId: c.id, amountUsd: 300.5, dueOn: today() }, ctx(S1.id), S1.actor),
    ).rejects.toThrow('exceeds_debt');
    await expect(
      recordPromise({ clientId: c.id, amountUsd: 100, dueOn: addDays(today(), -1) }, ctx(S1.id), S1.actor),
    ).rejects.toThrow('bad_date');
    await expect(
      recordPromise({ clientId: c.id, amountUsd: 100, dueOn: addDays(today(), 91) }, ctx(S1.id), S1.actor),
    ).rejects.toThrow('bad_date');

    const { id } = await recordPromise(
      { clientId: c.id, amountUsd: 100, dueOn: addDays(today(), 3) },
      ctx(S1.id),
      S1.actor,
    );
    await expect(
      recordPromise({ clientId: c.id, amountUsd: 50, dueOn: today() }, ctx(A.id), A.actor),
    ).rejects.toThrow('promise_open');

    const [p] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, id));
    expect(p!.taskId).toBeTruthy();
    const [task] = await db.select().from(tasks).where(eq(tasks.id, p!.taskId!));
    expect(task).toMatchObject({ assigneeId: S1.id, entityType: 'client', entityId: c.id, status: 'open' });
    // No amount on anything a non-money reader sees: the words and the code.
    expect(task!.title).toBe(`${PROMISE_TASK_TITLE} · ${c.code}`);
    const [after] = await db.select().from(clients).where(eq(clients.id, c.id));
    expect(after).toMatchObject({ nextActionAt: addDays(today(), 30), nextActionNote: 'Guangzhou narxi' });

    await expect(cancelPromise(id, ctx(S2.id), S2.actor)).rejects.toThrow('not_your_client');
    await cancelPromise(id, ctx(S1.id), S1.actor);
    await expect(cancelPromise(id, ctx(S1.id), S1.actor)).rejects.toThrow('not_open');
    const [closedTask] = await db.select().from(tasks).where(eq(tasks.id, p!.taskId!));
    expect(closedTask!.status).toBe('cancelled');
    expect((await clientPromises(c.id))[0]!.status).toBe('cancelled');
  });

  it('an unowned client’s call goes to whoever took the promise', async () => {
    const c = await mkClient(null);
    await ledger(c.id, 'charge', 80);
    const { id } = await recordPromise({ clientId: c.id, amountUsd: 80, dueOn: today() }, ctx(A.id), A.actor);
    const [p] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, id));
    const [task] = await db.select().from(tasks).where(eq(tasks.id, p!.taskId!));
    expect(task!.assigneeId).toBe(A.id);
    await cancelPromise(id, ctx(A.id), A.actor);
  });

  it('a seller who never signs in (0120) is no seller for the call — it falls to the recorder', async () => {
    // Reachable only by a forged client post: the pickers never offer a
    // no-login person. Without the rule `createTask` refuses
    // `assignee_no_login` into the catch that only LOGS — a promise with no
    // call at all.
    const [nobody] = await db
      .insert(users)
      .values({ fullName: `Qarz xitoy ${STAMP}`, phone: null, passwordHash: null, loginEnabled: false })
      .returning({ id: users.id });
    people.push(nobody!.id);
    const c = await mkClient(nobody!.id);
    await ledger(c.id, 'charge', 300);
    const { id } = await recordPromise(
      { clientId: c.id, amountUsd: 100, dueOn: addDays(today(), 3) },
      ctx(A.id),
      A.actor,
    );
    const [p] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, id));
    expect(p!.taskId).not.toBeNull();
    const [task] = await db.select().from(tasks).where(eq(tasks.id, p!.taskId!));
    expect(task!.assigneeId).toBe(A.id);
    await cancelPromise(id, ctx(A.id), A.actor);
  });

  it('kept when the money came — a so‘m payment a few dollars short included; the task closes itself', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 500);
    const { id } = await recordPromise({ clientId: c.id, amountUsd: 200, dueOn: today() }, ctx(S1.id), S1.actor);
    // 2 450 000 so'm at the day's rate is $197 — the client paid what he said.
    await ledger(c.id, 'payment', 197, { currency: 'UZS', amount: 2_450_000, createdAt: new Date(Date.now() + 1000) });
    await sweepPromises(new Date());
    const [p] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, id));
    expect(p!.status).toBe('kept');
    expect(p!.settledBy).toBeNull();
    const [task] = await db.select().from(tasks).where(eq(tasks.id, p!.taskId!));
    expect(task!.status).toBe('done');
  });

  it('the sweep closes only an OPEN task — a call the seller already closed keeps his words', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 120);
    const { id } = await recordPromise({ clientId: c.id, amountUsd: 120, dueOn: today() }, ctx(S1.id), S1.actor);
    const [p] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, id));
    await db
      .update(tasks)
      .set({ status: 'done', doneAt: new Date(), result: 'qo‘ng‘iroq qildim, ertaga to‘laydi' })
      .where(eq(tasks.id, p!.taskId!));
    await ledger(c.id, 'payment', 120, { createdAt: new Date(Date.now() + 1000) });
    await sweepPromises(new Date());
    const [task] = await db.select().from(tasks).where(eq(tasks.id, p!.taskId!));
    expect(task!.result).toBe('qo‘ng‘iroq qildim, ertaga to‘laydi');
  });

  it('two sweeps at once judge a promise ONCE — the claim is the UPDATE, not the read (#599)', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 60);
    const due = today();
    const { id } = await recordPromise({ clientId: c.id, amountUsd: 60, dueOn: due }, ctx(S1.id), S1.actor);
    const at = promiseBrokenAt(due);
    // Deterministic, not a race left to the scheduler: a second connection
    // holds the promise's row, so BOTH sweeps read it open and BOTH claims
    // queue behind the lock; released, the second claim re-reads the row the
    // first one committed. Two unsynchronised sweeps usually do not overlap
    // at all, and a test that only sometimes overlaps proves nothing (#166).
    const helper = postgres(process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/gsr_dev', {
      max: 1,
      onnotice: () => {},
    });
    const held = await helper.reserve();
    let sweeps: Promise<[Awaited<ReturnType<typeof sweepPromises>>, Awaited<ReturnType<typeof sweepPromises>>]>;
    try {
      await held`BEGIN`;
      await held`SELECT id FROM payment_promises WHERE id = ${id} FOR UPDATE`;
      sweeps = Promise.all([sweepPromises(at), sweepPromises(at)]);
      let waiting = 0;
      // Observed through the POOL: pg_stat_activity freezes inside an open
      // transaction, so the holder cannot watch for the waiters itself.
      for (let i = 0; i < 250 && waiting < 2; i += 1) {
        const rows = await db.execute<{ n: number }>(sql`
          SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'
             AND query ILIKE '%payment_promises%' AND pid <> pg_backend_pid()`);
        waiting = Number(rows[0]?.n ?? 0);
        if (waiting < 2) await new Promise((r) => setTimeout(r, 20));
      }
      expect(waiting, 'both sweeps must be queued on the claim').toBe(2);
      await held`COMMIT`;
    } finally {
      held.release();
      await helper.end();
    }
    const [first, second] = await sweeps!;
    expect(first.broken + second.broken).toBe(1);
    const alarms = await db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(
        and(
          eq(notifications.type, 'PaymentPromiseBroken'),
          eq(notifications.userId, S1.id),
          sql`${notifications.payload}->>'text' LIKE ${`%${c.code}%`}`,
        ),
      );
    expect(alarms).toHaveLength(1);
    const [p] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, id));
    await db.update(tasks).set({ status: 'cancelled' }).where(eq(tasks.id, p!.taskId!));
  });

  it('a dollar payment short of the promise is NOT kept', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 500);
    const { id } = await recordPromise({ clientId: c.id, amountUsd: 200, dueOn: today() }, ctx(S1.id), S1.actor);
    await ledger(c.id, 'payment', 197, { createdAt: new Date(Date.now() + 1000) });
    await sweepPromises(new Date());
    const [p] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, id));
    expect(p!.status).toBe('open');
    await cancelPromise(id, ctx(S1.id), S1.actor);
  });

  it('settled — not «kept» — when the debt went away without the payment', async () => {
    const c = await mkClient(S1.id);
    const charge = await ledger(c.id, 'charge', 90);
    const { id } = await recordPromise({ clientId: c.id, amountUsd: 90, dueOn: today() }, ctx(S1.id), S1.actor);
    await db
      .update(clientTransactions)
      .set({ voidedAt: new Date(), voidedBy: A.id, voidReason: 'xato' })
      .where(eq(clientTransactions.id, charge));
    await sweepPromises(new Date());
    const [p] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, id));
    expect(p!.status).toBe('settled');
  });

  it('broken at noon the day after — ONE alarm across two sweeps, to the seller and the money readers', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 250);
    const due = today();
    const { id } = await recordPromise({ clientId: c.id, amountUsd: 150, dueOn: due }, ctx(S1.id), S1.actor);
    const brokenAt = promiseBrokenAt(due);
    await sweepPromises(new Date(brokenAt.getTime() - 60_000));
    expect((await db.select().from(paymentPromises).where(eq(paymentPromises.id, id)))[0]!.status).toBe('open');
    await sweepPromises(brokenAt);
    await sweepPromises(new Date(brokenAt.getTime() + 3_600_000));
    const [p] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, id));
    expect(p!.status).toBe('broken');
    // The call stays open — a broken promise is exactly when somebody rings.
    expect((await db.select().from(tasks).where(eq(tasks.id, p!.taskId!)))[0]!.status).toBe('open');

    const alarms = await db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(
        and(eq(notifications.type, 'PaymentPromiseBroken'), sql`${notifications.payload}->>'text' LIKE ${`%${c.code}%`}`),
      );
    const toSeller = alarms.filter((row) => row.userId === S1.id);
    expect(toSeller).toHaveLength(1);
    expect(alarms.filter((row) => row.userId === A.id)).toHaveLength(1);
    expect(alarms.some((row) => row.userId === S2.id)).toBe(false);
    expect(alarms.some((row) => row.userId === W.id)).toBe(false);
    await db.update(tasks).set({ status: 'cancelled' }).where(eq(tasks.id, p!.taskId!));
  });

  const alarmsFor = async (code: string) =>
    db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(and(eq(notifications.type, 'PaymentPromiseBroken'), sql`${notifications.payload}->>'text' LIKE ${`%${code}%`}`));

  it('the alarm reaches whoever holds the call — a colleague the task was handed to, not the seller who handed it', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 90);
    const due = today();
    const { id } = await recordPromise({ clientId: c.id, amountUsd: 90, dueOn: due }, ctx(S1.id), S1.actor);
    const [p] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, id));
    await db.update(tasks).set({ assigneeId: S2.id }).where(eq(tasks.id, p!.taskId!));
    await sweepPromises(promiseBrokenAt(due));
    const alarms = await alarmsFor(c.code);
    expect(alarms.filter((row) => row.userId === S2.id)).toHaveLength(1);
    expect(alarms.some((row) => row.userId === S1.id)).toBe(false);
    await db.update(tasks).set({ status: 'cancelled' }).where(eq(tasks.id, p!.taskId!));
  });

  it('a seller who has LEFT hears nothing, so the alarm falls back to whoever took the promise', async () => {
    const seller = await mkUser('sales_manager', 'Ketgan');
    // A logist the owner re-ticked with the grant: he may promise for anyone
    // and is on neither the owner's nor the money readers' list.
    const logist = await mkUser('logist', 'L');
    const logistActor = { id: logist.id, permissions: new Set<string>([...logist.actor.permissions, 'finance.debt_override']) };
    const c = await mkClient(seller.id);
    await ledger(c.id, 'charge', 70);
    const due = today();
    const { id } = await recordPromise({ clientId: c.id, amountUsd: 70, dueOn: due }, ctx(logist.id), logistActor);
    // The call went to the seller, who then left the company.
    const [p] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, id));
    expect((await db.select().from(tasks).where(eq(tasks.id, p!.taskId!)))[0]!.assigneeId).toBe(seller.id);
    await db.update(users).set({ active: false }).where(eq(users.id, seller.id));
    await sweepPromises(promiseBrokenAt(due));
    const alarms = await alarmsFor(c.code);
    expect(alarms.filter((row) => row.userId === logist.id)).toHaveLength(1);
    await db.update(tasks).set({ status: 'cancelled' }).where(eq(tasks.id, p!.taskId!));
  });

  it('a new promise closes the broken one’s call — one «💵 To‘lov va’dasi» per client, never two', async () => {
    const c = await mkClient(S1.id);
    await ledger(c.id, 'charge', 300);
    const due = today();
    const first = await recordPromise({ clientId: c.id, amountUsd: 100, dueOn: due }, ctx(S1.id), S1.actor);
    await sweepPromises(promiseBrokenAt(due));
    const [broken] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, first.id));
    expect(broken!.status).toBe('broken');
    expect((await db.select().from(tasks).where(eq(tasks.id, broken!.taskId!)))[0]!.status).toBe('open');

    const second = await recordPromise(
      { clientId: c.id, amountUsd: 100, dueOn: addDays(today(), 2) },
      ctx(S1.id),
      S1.actor,
    );
    const [oldCall] = await db.select().from(tasks).where(eq(tasks.id, broken!.taskId!));
    expect(oldCall).toMatchObject({ status: 'done', result: 'Yangi va’da olindi' });
    const open = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.entityType, 'client'), eq(tasks.entityId, c.id), eq(tasks.status, 'open')));
    const [p2] = await db.select().from(paymentPromises).where(eq(paymentPromises.id, second.id));
    expect(open.map((row) => row.id)).toEqual([p2!.taskId]);
    await cancelPromise(second.id, ctx(S1.id), S1.actor);
  });

  it('the coming payments: open promises due in a window, soonest first, for a money reader', async () => {
    const early = await mkClient(S1.id);
    const late = await mkClient(S1.id);
    const outside = await mkClient(S1.id);
    for (const c of [early, late, outside]) await ledger(c.id, 'charge', 400);
    const a = await recordPromise({ clientId: late.id, amountUsd: 150, dueOn: addDays(today(), 5) }, ctx(S1.id), S1.actor);
    const b = await recordPromise({ clientId: early.id, amountUsd: 250, dueOn: addDays(today(), 1) }, ctx(S1.id), S1.actor);
    const x = await recordPromise({ clientId: outside.id, amountUsd: 50, dueOn: addDays(today(), 20) }, ctx(S1.id), S1.actor);
    await ledger(early.id, 'payment', 40, { createdAt: new Date(Date.now() + 1000) });

    const due = (await promisesDueBetween(sight, today(), addDays(today(), 6))).filter((row) =>
      [early.id, late.id, outside.id].includes(row.clientId),
    );
    expect(due.map((row) => [row.clientCode, row.amountUsd, row.paidSinceUsd, row.balanceUsd])).toEqual([
      [early.code, 250, 40, 360],
      [late.code, 150, 0, 400],
    ]);
    // A reversed or unreadable window answers nothing rather than guessing.
    expect(await promisesDueBetween(sight, addDays(today(), 6), today())).toEqual([]);
    expect(await promisesDueBetween(sight, 'ertaga', today())).toEqual([]);
    for (const p of [a, b, x]) await cancelPromise(p.id, ctx(S1.id), S1.actor);
  });
});
