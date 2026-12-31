import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/modules/platform/db/client';
import {
  auditLog, batches, boxes, clients, clientVeds, lotCompositionLines, lotCompositions, notifications, receiptDocChecks, receiptLots, receiptQuestions,
  receipts, roles, staffAway, userRoles, users, warehouses,
} from '@/modules/platform/db/schema';
import { ROLE_MATRIX } from '@/modules/platform/rbac/catalog';
import { truckDocs } from '@/modules/wms/docrules/truck';
import { setReceiptDoc } from '@/modules/wms/docrules/receipt';
import { dirOf, type DocKind } from '@/modules/wms/docrules/rule';
import type { SpecialKind } from '@/modules/wms/receipts/question-rules';
import { isClientInvoice, setClientInvoice } from '@/modules/wms/receipts/client-invoice';
import { setAway, setClientVed, shareClients, tieOnReceipt, vedTeam } from '@/modules/wms/receipts/client-ved';
import { mayReadReceipt } from '@/modules/wms/receipts/read-door';
import { answerQuestions, isClerk, isMine, maySendBack, questionRows, sendBack, visibleRows } from '@/modules/wms/receipts/questions';
import { setTaxRefund, taxRefundReceiptsAmong } from '@/modules/wms/receipts/tax-refund';

/**
 * A prixod's four questions, end to end (0180, docs/PRIXOD-TARTIBI.md): the
 * client's seller answers, the VED writes the tarkib or sends it back, and a
 * client standing on a super admin's account is the malumotchi's.
 */
const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const DAY = 86_400_000;
let [cn, uz, truckId] = ['', '', ''];
const user: Record<string, string> = {};
const client: Record<string, string> = {};
const receipt: Record<string, string> = {};
const lot: Record<string, string> = {};
let tiesBefore: (typeof clientVeds.$inferSelect)[] = [];

const actor = (key: string, codes: string[]) => ({ id: user[key]!, permissions: new Set(codes), warehouseScoped: false });
const seller = () => ({ actor: actor('seller', ['crm.leads']) });
const ved = () => ({ actor: actor('ved', ['ved.docs']) });
const clerk = () => ({ actor: actor('clerk', [...ROLE_MATRIX.info_clerk]) });
const refused = (promise: Promise<unknown>) => promise.then(() => 'ok', (err: { code?: string }) => err.code);
const row = async (key: string, now = new Date()) => (await questionRows({ now })).find((one) => one.receiptId === receipt[key]);
const mail = () => db.select().from(notifications).where(like(sql`payload::text`, `%${SFX}%`));

async function person(key: string, role: string) {
  const [u] = await db
    .insert(users)
    .values({ fullName: `Pq ${key} ${SFX}`, phone: `+99877${Math.floor(Math.random() * 1e7).toString().padStart(7, '0')}`, passwordHash: 'x' })
    .returning({ id: users.id });
  user[key] = u!.id;
  const [r] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, role));
  await db.insert(userRoles).values({ userId: u!.id, roleId: r!.id });
}

async function mint(key: string, clientId: string | null, warehouseId: string, status = 'in_stock') {
  const [r] = await db
    .insert(receipts)
    .values({ number: `PQ-${SFX}-${key}`, warehouseId, clientId, unclaimedMarking: clientId ? null : `NOBODY${SFX}`, status: 'confirmed', createdBy: user.ved!, confirmedAt: new Date(), confirmedBy: user.ved!, receivedAt: new Date() })
    .returning({ id: receipts.id });
  receipt[key] = r!.id;
  const [l] = await db
    .insert(receiptLots)
    .values({ receiptId: r!.id, seq: 1, letter: 'A', cycleNo: 1, productNameZh: '货', productNameRu: `Yuk ${key}`, boxCount: 2, dimsMode: 'mixed', totalWeightKg: '20', totalVolumeM3: '0.2' })
    .returning({ id: receiptLots.id });
  lot[key] = l!.id;
  await db.insert(boxes).values([1, 2].map((i) => ({ lotId: l!.id, seqInLot: i, shortCode: `PQ${SFX}${key}${i}`, status, currentWarehouseId: warehouseId })));
}

async function tarkib(key: string, tnvedCode: string | null) {
  await db.insert(lotCompositions).values({ lotId: lot[key]!, seenBoxCount: 2, savedBy: user.ved! }).onConflictDoNothing();
  await db.delete(lotCompositionLines).where(eq(lotCompositionLines.lotId, lot[key]!));
  await db.insert(lotCompositionLines).values({ lotId: lot[key]!, seq: 1, name: 'Krossovka', weightKg: '20', volumeM3: '0.2', tnvedCode });
}

beforeAll(async () => {
  tiesBefore = await db.select().from(clientVeds);
  await db.delete(clientVeds);
  await person('seller', 'sales_manager');
  await person('ved', 'ved_manager');
  await person('ved2', 'ved_manager');
  await person('clerk', 'info_clerk');
  await person('boss', 'super_admin');
  const wh = async (tag: string, country: string) =>
    (await db.insert(warehouses).values({ code: `${tag}${SFX.slice(0, 4)}`, name: `pq ${tag} ${SFX}`, country, type: country === 'CN' ? 'origin' : 'distribution', timezone: 'Asia/Shanghai', batchPrefix: `${tag}${SFX.slice(0, 4)}` }).returning({ id: warehouses.id }))[0]!.id;
  [cn, uz] = [await wh('PQ', 'CN'), await wh('PU', 'UZ')];
  for (const [key, manager] of [['own', 'seller'], ['boss', 'boss'], ['spare', 'seller']] as const) {
    client[key] = (await db.insert(clients).values({ clientCode: `PQ${key.toUpperCase().slice(0, 1)}${SFX}`, name: `Pq ${key} ${SFX}`, salesManagerId: user[manager]! }).returning({ id: clients.id }))[0]!.id;
  }
  truckId = (await db.insert(batches).values({ code: `PQ-${SFX}`, originWarehouseId: cn, destWarehouseId: uz, status: 'loading', createdBy: user.ved! } as never).returning({ id: batches.id }))[0]!.id;
  await mint('own', client.own!, cn);
  await mint('boss', client.boss!, cn);
  await mint('none', null, cn);
  await mint('landed', client.own!, uz, 'ready_for_pickup');
}, 60_000);

beforeEach(async () => {
  const ids = Object.values(receipt);
  await db.delete(receiptQuestions).where(inArray(receiptQuestions.receiptId, ids));
  await db.delete(lotCompositions).where(inArray(lotCompositions.lotId, Object.values(lot)));
  await db.delete(receiptDocChecks).where(inArray(receiptDocChecks.receiptId, ids));
  await db.delete(clientVeds);
  await db.delete(staffAway).where(inArray(staffAway.userId, Object.values(user)));
  await setTaxRefund(receipt.own!, false, ved());
  await setClientInvoice(receipt.own!, false, ved());
  await db.delete(notifications).where(like(sql`payload::text`, `%${SFX}%`));
});

afterAll(async () => {
  await db.delete(notifications).where(like(sql`payload::text`, `%${SFX}%`));
  await db.delete(clientVeds);
  if (tiesBefore.length > 0) await db.insert(clientVeds).values(tiesBefore);
  const lots = Object.values(lot);
  await db.delete(boxes).where(inArray(boxes.lotId, lots));
  await db.delete(receiptLots).where(inArray(receiptLots.id, lots));
  await db.delete(receipts).where(inArray(receipts.id, Object.values(receipt)));
  await db.delete(batches).where(eq(batches.id, truckId));
  await db.delete(clients).where(inArray(clients.id, Object.values(client)));
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, [cn, uz]));
  await db.update(users).set({ active: false }).where(inArray(users.id, Object.values(user)));
});

describe('whose turn', () => {
  it('starts with the seller, «not asked» is not «no», and only cargo in China is on the list', async () => {
    const got = (await row('own'))!;
    expect(got).toMatchObject({ turn: 'ask', askerId: user.seller, late: 0, boxes: 2, kg: 20 });
    expect(got.answers).toEqual({ goods: null, customs: null, tax: null, special: null });
    expect(got.unasked).toEqual(['goods', 'customs', 'tax', 'special']);
    expect(await row('landed')).toBeUndefined();
    // Cargo that came before this work existed is not late on anybody (0180's `prixod_questions_since`).
    await db.update(receipts).set({ receivedAt: new Date(Date.now() - 40 * DAY) }).where(eq(receipts.id, receipt.own!));
    const [{ days }] = (await db.execute(sql`
      SELECT extract(day FROM now() - (value #>> '{}')::timestamptz)::int AS days FROM settings WHERE key = 'prixod_questions_since'
    `)) as unknown as [{ days: number }];
    expect((await row('own'))!.late).toBeLessThanOrEqual(days);
    await db.update(receipts).set({ receivedAt: new Date() }).where(eq(receipts.id, receipt.own!));
    // The card still reads it, wherever it stands.
    expect((await questionRows({ receiptIds: [receipt.landed!], now: new Date() }))[0]?.receiptId).toBe(receipt.landed);
  });

  it('walks one prixod: the seller answers, the VED writes, a missing code keeps it his, then it is done', async () => {
    await setClientVed(client.own!, user.ved!, { actorId: user.boss! });
    await answerQuestions(receipt.own!, { goods: ' Krossovka 200 juft ', customs: 'ours', tax: 'no' }, seller());
    expect(await row('own')).toMatchObject({ turn: 'ask', unasked: ['special'], answers: { tax: 'no', customs: 'ours', goods: 'Krossovka 200 juft' } });
    await answerQuestions(receipt.own!, { special: [] }, seller());
    const his = (await row('own'))!;
    expect(his).toMatchObject({ turn: 'ved', vedId: user.ved, vedName: `Pq ved ${SFX}`, late: 0 });
    // His day starts at the last answer, not at the cargo's arrival.
    expect((await row('own', new Date(Date.now() + 2 * DAY)))!.late).toBe(1);
    await tarkib('own', null);
    expect(await row('own')).toMatchObject({ turn: 'ved', noTarkib: 0, noCode: 1 });
    await tarkib('own', '6404110000');
    expect(await row('own')).toMatchObject({ turn: 'done', late: 0 });
  });

  it('«ha» and «mijoz o‘zi» are written where every other screen reads them, and take «yo‘q» off', async () => {
    await answerQuestions(receipt.own!, { tax: 'no', customs: 'ours' }, seller());
    await answerQuestions(receipt.own!, { tax: 'yes', customs: 'client' }, seller());
    expect(await taxRefundReceiptsAmong([receipt.own!])).toEqual(new Set([receipt.own]));
    expect(await isClientInvoice(receipt.own!)).toBe(true);
    expect((await row('own'))!.answers).toMatchObject({ tax: 'yes', customs: 'client' });
    await answerQuestions(receipt.own!, { tax: 'no', customs: 'ours' }, seller());
    expect(await taxRefundReceiptsAmong([receipt.own!])).toEqual(new Set());
    expect(await isClientInvoice(receipt.own!)).toBe(false);
    expect((await row('own'))!.answers).toMatchObject({ tax: 'no', customs: 'ours' });
  });

  it('«pod klyuch» outranks a «mijoz o‘zi» set on the truck’s card', async () => {
    await db.update(receipts).set({ customsByClient: true }).where(eq(receipts.id, receipt.own!));
    expect((await row('own'))!.answers.customs).toBe('client');
    await answerQuestions(receipt.own!, { customs: 'ours' }, seller());
    expect((await row('own'))!.answers.customs).toBe('ours');
  });
});

describe('the VED sends it back', () => {
  const answered = () => answerQuestions(receipt.own!, { goods: 'Yuk', customs: 'ours', tax: 'no', special: ['battery'] }, seller());

  it('with a reason; the seller is told, and his «tuzatdim» gives the turn back and tells the VED', async () => {
    await setClientVed(client.own!, user.ved!, { actorId: user.boss! });
    expect(await refused(sendBack(receipt.own!, 'soni yo‘q', ved()))).toBe('not_yet');
    await answered();
    expect(await refused(sendBack(receipt.own!, ' a ', ved()))).toBe('reason');
    expect(await refused(sendBack(receipt.own!, 'soni yo‘q', seller()))).toBe('not_allowed');
    await sendBack(receipt.own!, 'soni yo‘q', ved());
    expect(await row('own')).toMatchObject({ turn: 'ask', unasked: [], returned: { reason: 'soni yo‘q', by: `Pq ved ${SFX}` } });
    expect((await mail()).map((m) => [m.userId, m.type])).toEqual([[user.seller, 'ReceiptQuestions']]);
    await answerQuestions(receipt.own!, {}, seller());
    expect(await row('own')).toMatchObject({ turn: 'ved', returned: null });
    expect((await mail()).map((m) => m.userId)).toContain(user.ved);
  });

  it('is written in the History, each answer with its own line', async () => {
    await answered();
    await sendBack(receipt.own!, 'soni yo‘q', ved());
    const said = (await db.select().from(auditLog).where(eq(auditLog.entityId, receipt.own!)).orderBy(auditLog.createdAt)).slice(-2);
    expect(said[0]!.after).toEqual({ askGoods: 'Yuk', askCustoms: 'pod klyuch', askTax: '✖', askSpecial: '🔋' });
    expect(said[1]!.after).toEqual({ askReturned: 'soni yo‘q' });
  });
});

describe('the papers both borders ask (0181)', () => {
  const answered = (special: SpecialKind[] = []) =>
    answerQuestions(receipt.own!, { goods: 'Yuk', customs: 'ours', tax: 'no', special }, seller());
  const paper = async (kind: DocKind) => (await row('own'))!.papers.find((item) => item.kind === kind);
  const say = async (kind: DocKind, answer: Parameters<typeof setReceiptDoc>[2], pass = false) =>
    setReceiptDoc(receipt.own!, kind, answer, await paper(kind), { actorId: user.ved! }, pass);

  it('are known the moment a code stands, hold the prixod, and let it go when each is answered', async () => {
    await answered();
    await tarkib('own', '0601101000');
    const got = (await row('own'))!;
    expect(got.owed).toEqual([{ owner: 'ved', step: 'papers' }]);
    const kinds = got.papers.filter((item) => item.open).map((item) => item.kind);
    expect(kinds).toContain('IKR');
    expect(kinds).toContain('X_QUAR');
    for (const kind of kinds) expect(await say(kind, { state: 'ready' })).toBe('ok');
    expect(await row('own')).toMatchObject({ turn: 'done', owed: [] });
    // Another good under another code asks again.
    await tarkib('own', '0602101000');
    expect((await paper('IKR'))!).toMatchObject({ open: true, check: { stale: true } });
  });

  it('«olinyapti» names who and when, still holds it, and is late only past its own date', async () => {
    await answered();
    await tarkib('own', '0601101000');
    const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
    expect(await say('IKR', { state: 'waiting' })).toBe('holder_required');
    for (const item of (await row('own'))!.papers.filter((i) => i.open)) await say(item.kind, { state: 'waiting', holder: 'factory', due: day(5) });
    expect(await row('own')).toMatchObject({ turn: 'ved', late: 0 });
    expect((await row('own', new Date(Date.now() + 4 * DAY)))!.late).toBe(0);
    expect((await row('own', new Date(Date.now() + 8 * DAY)))!.late).toBeGreaterThanOrEqual(2);
  });

  it('what the client SAID asks before any code does, and a brand has a paper no code names', async () => {
    await answered(['battery', 'brand']);
    const got = (await row('own'))!;
    expect(got.papers.map((item) => [item.kind, item.said, item.open])).toEqual([['X_BATT', true, true], ['X_BRAND', true, true]]);
    // The tarkib is still the first thing owed.
    expect(got.owed.map((one) => one.step)).toEqual(['tarkib', 'papers']);
    expect(await say('X_BRAND', { state: 'not_needed' })).toBe('reason_required');
    expect(await say('X_BRAND', { state: 'not_needed', note: 'brend yozuvi yo‘q' })).toBe('ok');
    expect((await paper('X_BRAND'))!.open).toBe(false);
  });

  it('the truck asks nothing the prixod aboard has answered, and asks again when a second prixod has not', async () => {
    const mine = async () => (await truckDocs(truckId))!.items.find((item) => item.kind === 'IKR')!;
    await answered();
    await tarkib('own', '0601101000');
    await db.update(boxes).set({ status: 'loading', currentBatchId: truckId }).where(eq(boxes.lotId, lot.own!));
    try {
      expect((await mine()).open).toBe(true);
      await say('IKR', { state: 'waiting', holder: 'client' });
      expect((await mine()).open).toBe(true);
      await say('IKR', { state: 'ready' });
      expect(await mine()).toMatchObject({ open: false, check: { state: 'ready', onPrixods: true } });
      await tarkib('boss', '0601101000');
      await db.update(boxes).set({ status: 'loading', currentBatchId: truckId }).where(eq(boxes.lotId, lot.boss!));
      expect((await mine()).open).toBe(true);
    } finally {
      await db.update(boxes).set({ status: 'in_stock', currentBatchId: null }).where(inArray(boxes.lotId, [lot.own!, lot.boss!]));
    }
  });

  it('cargo its client clears is asked nothing about entering Uzbekistan, but waits for his invoice', async () => {
    await answered();
    await tarkib('own', '0601101000');
    await answerQuestions(receipt.own!, { customs: 'client' }, seller());
    const got = (await row('own'))!;
    expect(got.papers.every((item) => dirOf(item.kind) === 'cn_export')).toBe(true);
    expect(got.owed).toContainEqual({ owner: 'ask', step: 'invoice' });
  });

  it('a tax refund waits for its papers, on the logist', async () => {
    await answered();
    await tarkib('own', '6404110000');
    for (const item of (await row('own'))!.papers.filter((i) => i.open)) await say(item.kind, { state: 'ready' });
    await answerQuestions(receipt.own!, { tax: 'yes' }, seller());
    const got = (await row('own'))!;
    expect(got).toMatchObject({ turn: 'logist', refund: 'none', owed: [{ owner: 'logist', step: 'refund' }] });
    expect(isMine(got, actor('ved2', ['plans.manage']), false)).toBe(true);
    expect(isMine(got, actor('ved', ['ved.docs', 'plans.manage']), false)).toBe(false);
  });
});

describe('who sees and who answers', () => {
  it('a client on a super admin’s account and cargo with no owner are the malumotchi’s', async () => {
    expect(await row('boss')).toMatchObject({ askerId: null });
    expect(await row('none')).toMatchObject({ askerId: null, code: `NOBODY${SFX}` });
    await answerQuestions(receipt.boss!, { tax: 'no' }, clerk());
    expect((await row('boss'))!.answers.tax).toBe('no');
    const mine = (await row('boss'))!;
    expect(isMine(mine, clerk().actor, true)).toBe(true);
    // A seller's prixod joins them the day he is late.
    expect(isMine((await row('own'))!, clerk().actor, true)).toBe(false);
    expect(isMine((await row('own', new Date(Date.now() + 2 * DAY)))!, clerk().actor, true)).toBe(true);
  });

  it('the role works beside another job — a keeper’s too — and while nobody holds it the work is the admins’', async () => {
    const both = { actor: { ...actor('clerk', ['receipts.edit', 'receipts.ask']), warehouseScoped: true, warehouseIds: [] as string[] } };
    await answerQuestions(receipt.boss!, { special: [] }, both);
    expect(await mayReadReceipt(both.actor, { id: receipt.boss!, warehouseId: cn })).toBe(true);
    expect((await row('boss'))!.clerks).toContain(`Pq clerk ${SFX}`);
    expect(isClerk({ roles: ['warehouse_operator', 'info_clerk'] }, ['x'])).toBe(true);
    expect(isClerk({ roles: ['super_admin'] }, ['x'])).toBe(false);
    expect(isClerk({ roles: ['super_admin'] }, [])).toBe(true);
    expect(isClerk({ roles: ['sales_manager'] }, [])).toBe(false);
  });

  it('a seller answers and sees his own clients alone; the warehouse answers nothing', async () => {
    expect(await refused(answerQuestions(receipt.boss!, { tax: 'no' }, seller()))).toBe('not_allowed');
    const packer = { actor: { ...actor('seller', ['receipts.edit', 'crm.leads']), warehouseScoped: true } };
    expect(await refused(answerQuestions(receipt.own!, { tax: 'no' }, packer))).toBe('not_allowed');
    const all = await questionRows({ now: new Date() });
    expect(visibleRows(all, seller().actor).map((r) => r.receiptId)).toEqual([receipt.own]);
    expect(visibleRows(all, clerk().actor)).toHaveLength(all.length);
    expect(maySendBack(clerk().actor)).toBe(false);
  });
});

describe('one client, one VED', () => {
  it('shares every client among the chosen, keeps a hand-made choice, and a new client goes to the lighter one', async () => {
    const team = [user.ved!, user.ved2!];
    await setClientVed(client.own!, user.ved2!, { actorId: user.boss! });
    await shareClients(team, false, { actorId: user.boss! });
    const ties = await db.select().from(clientVeds);
    expect(ties.find((t) => t.clientId === client.own)!.userId).toBe(user.ved2);
    const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM clients WHERE active`)) as unknown as [{ n: number }];
    expect(ties).toHaveLength(n);
    expect(await shareClients(team, false, { actorId: user.boss! })).toBe(0);
    const mine = (await vedTeam()).filter((m) => team.includes(m.id));
    expect(Math.abs(mine[0]!.clients - mine[1]!.clients)).toBeLessThanOrEqual(n / 2);

    await db.delete(clientVeds).where(eq(clientVeds.clientId, client.own!));
    await tieOnReceipt({ payload: { receiptId: receipt.own } });
    expect((await db.select().from(clientVeds).where(eq(clientVeds.clientId, client.own!)))).toHaveLength(1);
  });

  it('nobody is chosen by the machine before the first sharing, and only a VED is ever tied', async () => {
    await tieOnReceipt({ payload: { receiptId: receipt.own } });
    expect(await db.select().from(clientVeds)).toEqual([]);
    expect(await refused(setClientVed(client.own!, user.seller!, { actorId: user.boss! }))).toBe('not_a_ved');
    expect(await refused(shareClients([user.seller!], false, { actorId: user.boss! }))).toBe('nobody');
  });

  it('while one is away a colleague has the turn, and it returns with him', async () => {
    await setClientVed(client.own!, user.ved!, { actorId: user.boss! });
    await setClientVed(client.spare!, user.ved2!, { actorId: user.boss! });
    await setAway(user.ved!, true, { actorId: user.boss! });
    expect(await row('own')).toMatchObject({ vedId: user.ved2, insteadOf: `Pq ved ${SFX}` });
    await setAway(user.ved!, false, { actorId: user.boss! });
    expect(await row('own')).toMatchObject({ vedId: user.ved, insteadOf: null });
  });
});
