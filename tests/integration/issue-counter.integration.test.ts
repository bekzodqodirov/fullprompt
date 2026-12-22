import 'dotenv/config';
import { eq, inArray, sql } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The one message a press sends is a row, and the row is what is asserted: the
// drain that would carry it to Telegram is not this file's subject, and its
// queue must not be started by a test process.
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: async () => {},
}));

import { db, pgClient } from '@/modules/platform/db/client';
import { handovers, notifications, roles, telegramLinks, userRoles, users, warehouses } from '@/modules/platform/db/schema';
import { addDays, tashkentDay, tashkentDayStart } from '@/modules/platform/time/tashkent';
import { issuedHandovers } from '@/modules/wms/client-cabinet/service';
import { clientFeed } from '@/modules/wms/crm/feed';
import { debtReleases, type DebtReleaseFilter } from '@/modules/wms/debt/releases';
import { actLines, handoverActRows } from '@/modules/wms/documents/handover-act';
import { companyMoneySight } from '@/modules/wms/finance/scope';
import { inventorySnapshot, reconcileInventory } from '@/modules/wms/inventory/service';
import { counterBoxes, counterFacts } from '@/modules/wms/issue/counter';
import { issueParties } from '@/modules/wms/issue/parties';
import { handedOver, returnIssued, ReturnIssuedError, type Returner } from '@/modules/wms/issue/returns';
import {
  handoverIdOf,
  issueCargo,
  issueCargoSchema,
  IssueError,
  unpricedIssuedAudience,
  type IssueCargoInput,
} from '@/modules/wms/issue/service';
import { uncollectedCargo } from '@/modules/wms/issue/waiting';
import { issuedFacts } from '@/modules/wms/notices/client-summary';

/**
 * The counter (docs/YUK-BERISH.md, 2026-12-22): cargo leaves a warehouse by a
 * COUNT per (lot, truck, crate), for every code of one person in one press,
 * with nobody asked — and a wrong press comes back by count too.
 *
 * What makes a count dangerous is what this file is about. A repeated request
 * hands out ANOTHER n cartons, a second phone counts out the same pile, a
 * number typed for one truck empties another, and none of it leaves a carton
 * somebody can hold up afterwards. So every case here ends by reading the
 * cartons themselves, in the database, and never the answer the press gave.
 *
 * The cargo is minted straight into the tables, with the movements a prixod, a
 * departure and an unload write (the shapes of `confirmReceipt`, `departBatch`
 * and `landUnloadInput`) — a 700-carton client through the phone's doors is
 * two minutes of scans. The road itself is walked in issue-truck-in.
 */

const S = String(Date.now()).slice(-6);
let seq = 0;
const next = () => `${S}${String(++seq).padStart(2, '0')}`;

let actorId = '';
let actorName = '';
/** A second pair of hands at the same counter. */
let colleagueId = '';
let colleagueName = '';
const W = { cn: '', here: '', other: '' };
const made = { clients: [] as string[], trucks: [] as string[], receipts: [] as string[], users: [] as string[], people: [] as string[] };
const ctx = (id = actorId) => ({ actorId: id, ip: null, userAgent: null });

const list = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
const one = async <T>(query: ReturnType<typeof sql>): Promise<T> => ((await db.execute(query)) as unknown as T[])[0]!;

async function mkClient(over: { phones?: string[]; name?: string; personId?: string; chat?: boolean } = {}) {
  const code = `IQ${next()}`;
  const row = await one<{ id: string }>(sql`
    INSERT INTO clients (id, client_code, name, phones, person_id)
    VALUES (gen_random_uuid(), ${code}, ${over.name ?? `Peshtaxta ${code}`}, ${JSON.stringify(over.phones ?? [])}::jsonb, ${over.personId ?? null}::uuid)
    RETURNING id`);
  made.clients.push(row.id);
  // Only a customer with a chat is owed a message at all.
  if (over.chat) {
    await db.execute(sql`
      INSERT INTO client_telegram_links (id, client_id, telegram_chat_id, status, linked_at)
      VALUES (gen_random_uuid(), ${row.id}::uuid, ${`77${next()}`}::bigint, 'linked', now())`);
  }
  return { id: row.id, code };
}
type Client = Awaited<ReturnType<typeof mkClient>>;

async function mkTruck(plate: string | null = null, dest = W.here) {
  const code = `IQT-${next()}`;
  const row = await one<{ id: string }>(sql`
    INSERT INTO batches (id, code, origin_warehouse_id, dest_warehouse_id, type, status, vehicle_plate, departed_at, arrived_at, created_by)
    VALUES (gen_random_uuid(), ${code}, ${W.cn}::uuid, ${dest}::uuid, 'export', 'arrived', ${plate}, now() - interval '9 days', now(), ${actorId}::uuid)
    RETURNING id`);
  made.trucks.push(row.id);
  return { id: row.id, code, plate };
}

interface Lot {
  receiptId: string;
  lotId: string;
  /** In carton order: `boxes[0]` is №1. */
  boxes: string[];
}

/** A confirmed prixod of one lot, 10 kg and 0.1 m³ a carton, standing where it was received. */
async function mkLot(owner: Client | { marking: string }, n: number, at = W.cn, letter = 'A'): Promise<Lot> {
  const receiptId = uuidv4();
  const lotId = uuidv4();
  const clientId = 'id' in owner ? owner.id : null;
  const marking = 'marking' in owner ? owner.marking : null;
  await db.execute(sql`
    INSERT INTO receipts (id, number, warehouse_id, client_id, unclaimed_marking, status, confirmed_at, confirmed_by, created_by)
    VALUES (${receiptId}::uuid, ${`IQR-${next()}`}, ${at}::uuid, ${clientId}::uuid, ${marking}, 'confirmed', now(), ${actorId}::uuid, ${actorId}::uuid)`);
  made.receipts.push(receiptId);
  await db.execute(sql`
    INSERT INTO receipt_lots (id, receipt_id, seq, letter, product_name_zh, product_name_ru, box_count, dims_mode, total_weight_kg, total_volume_m3)
    VALUES (${lotId}::uuid, ${receiptId}::uuid, 1, ${letter}, '柜台货', 'Товар прилавка', ${n}, 'mixed', ${n * 10}, ${(n / 10).toFixed(4)})`);
  const code = `IQ${next()}`;
  await db.execute(sql`
    INSERT INTO boxes (id, lot_id, short_code, seq_in_lot, status, current_warehouse_id)
    SELECT gen_random_uuid(), ${lotId}::uuid, ${code} || '-' || i, i, 'in_stock', ${at}::uuid FROM generate_series(1, ${n}::int) i`);
  await db.execute(sql`
    INSERT INTO box_movements (box_id, to_warehouse_id, to_status, cause, ref_type, ref_id, actor_id)
    SELECT id, ${at}::uuid, 'in_stock', 'receipt', 'receipt', ${receiptId}::uuid, ${actorId}::uuid FROM boxes WHERE lot_id = ${lotId}::uuid`);
  const rows = (await db.execute(sql`SELECT id FROM boxes WHERE lot_id = ${lotId}::uuid ORDER BY seq_in_lot`)) as unknown as { id: string }[];
  return { receiptId, lotId, boxes: rows.map((row) => row.id) };
}

/** Cartons №from…№to of the lot ride this truck and are unloaded at its destination. */
async function land(lot: Lot, truck: { id: string }, from = 1, to = lot.boxes.length, at = W.here) {
  const range = sql`lot_id = ${lot.lotId}::uuid AND seq_in_lot BETWEEN ${from} AND ${to}`;
  await db.execute(sql`
    INSERT INTO box_movements (box_id, from_warehouse_id, to_warehouse_id, from_status, to_status, cause, ref_type, ref_id, actor_id)
    SELECT id, current_warehouse_id, ${at}::uuid, 'loading', 'in_transit', 'batch_departed', 'batch', ${truck.id}::uuid, ${actorId}::uuid FROM boxes WHERE ${range}`);
  await db.execute(sql`
    INSERT INTO box_movements (box_id, from_warehouse_id, to_warehouse_id, from_status, to_status, cause, ref_type, ref_id, actor_id)
    SELECT id, NULL, ${at}::uuid, 'in_transit', 'ready_for_pickup', 'unload_scan', 'batch', ${truck.id}::uuid, ${actorId}::uuid FROM boxes WHERE ${range}`);
  await db.execute(sql`UPDATE boxes SET status = 'ready_for_pickup', current_warehouse_id = ${at}::uuid WHERE ${range}`);
}

/** A lot off a truck of its own: the ordinary thing standing at a counter. */
async function arrived(client: Client, n: number, truck?: { id: string }) {
  const by = truck ?? (await mkTruck());
  const lot = await mkLot(client, n);
  await land(lot, by);
  return { ...lot, truckId: by.id };
}

async function crateUp(client: Client, lot: Lot, from: number, to: number) {
  const code = `CR-IQ${next()}`;
  const row = await one<{ id: string }>(sql`
    INSERT INTO crates (id, code, warehouse_id, client_id, created_by)
    VALUES (gen_random_uuid(), ${code}, ${W.here}::uuid, ${client.id}::uuid, ${actorId}::uuid) RETURNING id`);
  await db.execute(sql`UPDATE boxes SET crate_id = ${row.id}::uuid WHERE lot_id = ${lot.lotId}::uuid AND seq_in_lot BETWEEN ${from} AND ${to}`);
  return { id: row.id, code };
}

type Line = IssueCargoInput['groups'][number]['lines'][number];
const line = (lot: { lotId: string }, truckId: string | null, n: number, seen: number, over: Partial<Line> = {}): Line => ({
  lotId: lot.lotId,
  truckId,
  crateId: null,
  n,
  seen,
  boxIds: [],
  ...over,
});

/** What the phone posts — through the schema, as the action receives it. */
function press(groups: { client: Client; lines: Line[] }[], over: Partial<IssueCargoInput> = {}): IssueCargoInput {
  return issueCargoSchema.parse({
    pressId: uuidv4(),
    warehouseId: W.here,
    party: groups.map((group) => group.client.id),
    personName: 'Bobur Oluvchi',
    personPhone: '+998901112233',
    groups: groups.map((group) => ({ clientId: group.client.id, lines: group.lines })),
    ...over,
  });
}

async function refusal(p: Promise<unknown>): Promise<{ code: string; detail: Record<string, string | number> }> {
  try {
    await p;
  } catch (err) {
    if (err instanceof IssueError || err instanceof ReturnIssuedError) return { code: err.code, detail: err.detail };
    throw err;
  }
  throw new Error('expected a refusal');
}

/** The carton NUMBERS of a lot in this status — the cartons' own word. */
async function seqs(lot: { lotId: string }, status: string): Promise<number[]> {
  const rows = (await db.execute(sql`
    SELECT seq_in_lot AS n FROM boxes WHERE lot_id = ${lot.lotId}::uuid AND status = ${status} ORDER BY seq_in_lot`)) as unknown as { n: number }[];
  return rows.map((row) => Number(row.n));
}
/** How often a carton of this lot left, by the ledger: twice is the whole danger of a count. */
async function movesOf(lot: { lotId: string }, cause: string): Promise<number> {
  const row = await one<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM box_movements m JOIN boxes b ON b.id = m.box_id WHERE b.lot_id = ${lot.lotId}::uuid AND m.cause = ${cause}`);
  return Number(row.n);
}
async function handoversOf(client: Client) {
  return db.select().from(handovers).where(eq(handovers.clientId, client.id));
}
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

async function charge(client: Client, usd: number, over: { batchId?: string } = {}) {
  await db.execute(sql`
    INSERT INTO client_transactions (id, client_id, type, amount, currency, rate_to_usd, amount_usd, tx_date, batch_id, created_by)
    VALUES (gen_random_uuid(), ${client.id}::uuid, 'charge', ${usd}, 'USD', 1, ${usd}, ${tashkentDay()}::date, ${over.batchId ?? null}::uuid, ${actorId}::uuid)`);
}

const operatorAt = (...warehouseIds: string[]): Returner => ({
  permissions: new Set(['scan.issue', 'scan.unload']),
  roles: ['warehouse_operator'],
  warehouseScoped: true,
  warehouseIds,
});
const admin: Returner = { permissions: new Set(['scan.issue']), roles: ['admin'], warehouseScoped: false, warehouseIds: [] };

const sight = companyMoneySight({ id: 'x', permissions: new Set(['finance.manage', 'finance.reports']) })!;
const EVERY: DebtReleaseFilter = { from: null, to: null, approverId: null, freeOnly: false, includeReturned: true };
async function releasesOf(client: Client) {
  return (await debtReleases(sight, EVERY, 100_000)).rows.filter((row) => row.clientId === client.id);
}

beforeAll(async () => {
  const mintUser = async (label: string) => {
    const [row] = await db
      .insert(users)
      .values({ phone: `+9989${next()}`, fullName: `${label} ${S}`, passwordHash: 'x', locale: 'uz', active: true })
      .returning({ id: users.id, name: users.fullName });
    made.users.push(row!.id);
    return row!;
  };
  const keeper = await mintUser('Sardor');
  const other = await mintUser('Jasur');
  [actorId, actorName, colleagueId, colleagueName] = [keeper.id, keeper.name, other.id, other.name];
  const wh = async (code: string, country: string, type: string, issues: boolean) =>
    (
      await db
        .insert(warehouses)
        .values({
          code: `${code}${S}`,
          batchPrefix: `${code}${S}`,
          name: `Peshtaxta ${code}`,
          country,
          type,
          timezone: country === 'CN' ? 'Asia/Shanghai' : 'Asia/Tashkent',
          issuesToClients: issues,
        })
        .returning({ id: warehouses.id })
    )[0]!.id;
  W.cn = await wh('IQC', 'CN', 'origin', false);
  W.here = await wh('IQU', 'UZ', 'distribution', true);
  W.other = await wh('IQV', 'UZ', 'distribution', true);
});

/**
 * Everything minted goes: a debtor with unpriced cargo left behind is a row on
 * the dashboard, the register and /finance/narxsiz of every later spec. What
 * the audit log points at — the warehouses and the two keepers — is
 * deactivated instead (its rows are never deleted).
 */
afterAll(async () => {
  if (made.clients.length) {
    const mine = sql`(SELECT id FROM handovers WHERE client_id IN (${list(made.clients)}) OR receipt_id IN (${list(made.receipts)}))`;
    const cargo = sql`(SELECT b.id FROM boxes b JOIN receipt_lots l ON l.id = b.lot_id WHERE l.receipt_id IN (${list(made.receipts)}))`;
    await db.execute(sql`DELETE FROM notifications WHERE event_id IN (SELECT id FROM events WHERE entity_id IN ${mine})`);
    await db.execute(sql`DELETE FROM notifications WHERE type = 'UnpricedIssued' AND (payload->>'text' LIKE ${`%Berdi: ${actorName}%`} OR payload->>'text' LIKE ${`%Berdi: ${colleagueName}%`})`);
    await db.execute(sql`DELETE FROM events WHERE entity_id IN ${mine} OR entity_id IN (${list([W.here, W.other])})`);
    await db.execute(sql`DELETE FROM client_notices WHERE client_id IN (${list(made.clients)})`);
    await db.execute(sql`DELETE FROM client_telegram_links WHERE client_id IN (${list(made.clients)})`);
    await db.execute(sql`DELETE FROM scan_events WHERE box_id IN ${cargo}`);
    await db.execute(sql`DELETE FROM box_movements WHERE box_id IN ${cargo}`);
    await db.execute(sql`DELETE FROM client_transactions WHERE client_id IN (${list(made.clients)})`);
    await db.execute(sql`DELETE FROM handovers WHERE id IN ${mine}`);
    await db.execute(sql`DELETE FROM boxes WHERE id IN ${cargo}`);
    await db.execute(sql`DELETE FROM receipt_lots WHERE receipt_id IN (${list(made.receipts)})`);
    await db.execute(sql`DELETE FROM receipts WHERE id IN (${list(made.receipts)})`);
    await db.execute(sql`DELETE FROM crates WHERE client_id IN (${list(made.clients)})`);
    if (made.trucks.length) await db.execute(sql`DELETE FROM batches WHERE id IN (${list(made.trucks)})`);
    await db.execute(sql`DELETE FROM clients WHERE id IN (${list(made.clients)})`);
  }
  if (made.people.length) await db.execute(sql`DELETE FROM crm_people WHERE id IN (${list(made.people)})`);
  if (made.users.length) {
    await db.delete(notifications).where(inArray(notifications.userId, made.users));
    await db.delete(telegramLinks).where(inArray(telegramLinks.userId, made.users));
    await db.delete(userRoles).where(inArray(userRoles.userId, made.users));
    await db.update(users).set({ active: false }).where(inArray(users.id, made.users));
  }
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, Object.values(W).filter(Boolean)));
  await pgClient.end();
});

describe('the bug: a press over five hundred cartons', () => {
  it('700 cartons go in one press — every one of them once, on one handover', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 700);
    const result = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 700, 700)] }]), ctx());
    expect([result.boxes, result.replay, result.groups.length]).toEqual([700, false, 1]);
    expect(await seqs(lot, 'issued')).toEqual(range(1, 700));
    expect(await movesOf(lot, 'issued')).toBe(700);
    const act = await handoverActRows(result.groups[0]!.handoverId);
    expect(act).toHaveLength(700);
    // The paper is one line «× 700», not seven hundred codes nobody read.
    expect(actLines(act).map((row) => [row.code, row.n])).toEqual([[null, 700]]);
  });

  it('1 200 across two codes of one person: two handovers of ONE transaction', async () => {
    const a = await mkClient({ chat: true });
    const b = await mkClient({ chat: true });
    const lotA = await arrived(a, 800);
    const lotB = await arrived(b, 400);
    const input = press([
      { client: a, lines: [line(lotA, lotA.truckId, 800, 800)] },
      { client: b, lines: [line(lotB, lotB.truckId, 400, 400)] },
    ]);
    const result = await issueCargo(input, ctx());
    expect(result.groups.map((g) => [g.clientCode, g.boxes])).toEqual([
      [a.code, 800],
      [b.code, 400],
    ]);
    expect((await seqs(lotA, 'issued')).length + (await seqs(lotB, 'issued')).length).toBe(1200);
    const [handA] = await handoversOf(a);
    const [handB] = await handoversOf(b);
    expect(handA!.id).not.toBe(handB!.id);
    // `now()` is the transaction's own instant: one instant, one transaction.
    expect(handA!.createdAt.getTime()).toBe(handB!.createdAt.getTime());
    // One message to each code, never one for both (the notice is the code's).
    const notices = (await db.execute(sql`
      SELECT client_id FROM client_notices WHERE kind = 'issued' AND ref_id IN (${list([handA!.id, handB!.id])})`)) as unknown as unknown[];
    expect(notices).toHaveLength(2);
  }, 30_000);

  it('the second code refused = nobody got anything, not a trace of the first', async () => {
    const a = await mkClient({ chat: true });
    const b = await mkClient({ chat: true });
    const lotA = await arrived(a, 6);
    const lotB = await arrived(b, 4);
    const input = press([
      { client: a, lines: [line(lotA, lotA.truckId, 6, 6)] },
      { client: b, lines: [line(lotB, lotB.truckId, 5, 4)] },
    ]);
    expect(await refusal(issueCargo(input, ctx()))).toEqual({ code: 'not_enough', detail: { lotId: lotB.lotId, have: 4 } });
    expect(await seqs(lotA, 'ready_for_pickup')).toEqual(range(1, 6));
    expect(await movesOf(lotA, 'issued')).toBe(0);
    expect([...(await handoversOf(a)), ...(await handoversOf(b))]).toEqual([]);
    const said = await one<{ n: number }>(sql`
      SELECT ((SELECT count(*) FROM events WHERE entity_id = ${handoverIdOf(input.pressId, a.id)}::uuid)
            + (SELECT count(*) FROM client_notices WHERE client_id = ${a.id}::uuid AND kind = 'issued'))::int AS n`);
    expect(Number(said.n)).toBe(0);
    // …and the very same press, corrected, is a first press and not a replay.
    input.groups[1]!.lines[0]!.n = 4;
    expect((await issueCargo(input, ctx())).replay).toBe(false);
    expect(await seqs(lotB, 'issued')).toEqual(range(1, 4));
  });

  it('nothing typed, no actor and more than a day’s trucks are each refused by name', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 2);
    const input = press([{ client, lines: [line(lot, lot.truckId, 1, 2)] }]);
    expect((await refusal(issueCargo(input, { actorId: null }))).code).toBe('unauthenticated');
    const huge = press([
      { client, lines: [line(lot, lot.truckId, 20_000, 2), line(lot, null, 1, 2)] },
    ]);
    expect(await refusal(issueCargo(huge, ctx()))).toEqual({ code: 'too_many', detail: { max: 20_000 } });
    // The phone cannot post a zero, a code twice, a line twice or more named cartons than counted.
    const bad = (over: object) => issueCargoSchema.safeParse({ ...input, ...over }).success;
    const [group] = input.groups;
    const [first] = group!.lines;
    expect(bad({})).toBe(true);
    expect(bad({ groups: [{ ...group!, lines: [{ ...first!, n: 0 }] }] })).toBe(false);
    expect(bad({ groups: [group!, group!] })).toBe(false);
    expect(bad({ groups: [{ ...group!, lines: [first!, first!] }] })).toBe(false);
    expect(bad({ groups: [{ ...group!, lines: [{ ...first!, boxIds: lot.boxes }] }] })).toBe(false);
    expect(bad({ party: [uuidv4()] })).toBe(false);
    // No phone in the book must not stop the queue (his 3a); no name does.
    expect(bad({ personPhone: '' })).toBe(true);
    expect(bad({ personName: ' B ' })).toBe(false);
    expect(await seqs(lot, 'issued')).toEqual([]);
  });
});

describe('which cartons a number takes', () => {
  it('two trucks brought one lot: the count empties the NAMED truck and no other', async () => {
    const client = await mkClient();
    const first = await mkTruck();
    const second = await mkTruck();
    const lot = await mkLot(client, 20);
    await land(lot, first, 1, 10);
    await land(lot, second, 11, 20);
    await issueCargo(press([{ client, lines: [line(lot, second.id, 4, 10)] }]), ctx());
    expect(await seqs(lot, 'issued')).toEqual([11, 12, 13, 14]);
    // Sixteen of the lot stand here, and the second truck still has six.
    expect(await refusal(issueCargo(press([{ client, lines: [line(lot, second.id, 7, 6)] }]), ctx()))).toEqual({
      code: 'not_enough',
      detail: { lotId: lot.lotId, have: 6 },
    });
    // The first truck's ten are «mashinasiz» for nobody.
    expect((await refusal(issueCargo(press([{ client, lines: [line(lot, null, 1, 1)] }]), ctx()))).code).toBe('changed');
    expect(await seqs(lot, 'issued')).toEqual([11, 12, 13, 14]);
  });

  it('a crate is a place of its own: a loose count never reaches in, the crate goes whole or opened', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 10);
    const crate = await crateUp(client, lot, 1, 4);
    const shelf = (await issueParties(W.here)).parties.flatMap((p) => p.codes).find((c) => c.clientId === client.id)!;
    expect(shelf.lines.map((l) => [l.crateCode, l.n]).sort((x, y) => Number(x[1]) - Number(y[1]))).toEqual([
      [crate.code, 4],
      [null, 6],
    ]);
    expect(await refusal(issueCargo(press([{ client, lines: [line(lot, lot.truckId, 7, 6)] }]), ctx()))).toEqual({
      code: 'not_enough',
      detail: { lotId: lot.lotId, have: 6 },
    });
    await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 3, 6)] }]), ctx());
    // №1-4 are in the crate, so the loose count began at №5.
    expect(await seqs(lot, 'issued')).toEqual([5, 6, 7]);
    // Opened and counted: two of the four.
    await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 2, 4, { crateId: crate.id })] }]), ctx());
    expect(await seqs(lot, 'issued')).toEqual([1, 2, 5, 6, 7]);
    const left = await one<{ n: number }>(sql`SELECT count(*)::int AS n FROM boxes WHERE crate_id = ${crate.id}::uuid`);
    expect(Number(left.n)).toBe(2);
  });

  it('scanned cartons go first and are recorded as scanned; the rest is a count', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 9);
    const named = [lot.boxes[7]!, lot.boxes[4]!];
    const result = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 5, 9, { boxIds: named })] }]), ctx());
    expect(await seqs(lot, 'issued')).toEqual([1, 2, 3, 5, 8]);
    const how = (await db.execute(sql`
      SELECT b.seq_in_lot AS n, e.manual_reason AS how FROM scan_events e JOIN boxes b ON b.id = e.box_id
       WHERE e.handover_id = ${result.groups[0]!.handoverId}::uuid ORDER BY b.seq_in_lot`)) as unknown as { n: number; how: string }[];
    expect(how.map((row) => [Number(row.n), row.how])).toEqual([
      [1, 'issue_count'],
      [2, 'issue_count'],
      [3, 'issue_count'],
      [5, 'issue_screen'],
      [8, 'issue_screen'],
    ]);
    // On the paper a scanned carton is its code, the counted ones are «× 3».
    const paper = actLines(await handoverActRows(result.groups[0]!.handoverId));
    expect(paper.filter((row) => row.code !== null)).toHaveLength(2);
    expect(paper.filter((row) => row.code === null).map((row) => row.n)).toEqual([3]);
  });

  it('a carton the phone names must be on that very line — a forged, foreign, crated or gone one stops the press', async () => {
    const client = await mkClient();
    const stranger = await mkClient();
    const first = await mkTruck();
    const second = await mkTruck();
    const lot = await mkLot(client, 12);
    await land(lot, first, 1, 8);
    await land(lot, second, 9, 12);
    const foreign = await arrived(stranger, 2);
    await crateUp(client, lot, 7, 8);
    await issueCargo(press([{ client, lines: [line(lot, first.id, 1, 6)] }]), ctx());
    const naming = (id: string) => issueCargo(press([{ client, lines: [line(lot, first.id, 2, 5, { boxIds: [id] })] }]), ctx());
    for (const id of [uuidv4(), foreign.boxes[0]!, lot.boxes[8]!, lot.boxes[6]!]) {
      // WHICH carton, or the phone sends the same refused press for ever (review KEEP-10).
      expect(await refusal(naming(id))).toEqual({ code: 'box_not_available', detail: { lotId: lot.lotId, boxIds: id } });
    }
    expect(await seqs(lot, 'issued')).toEqual([1]);
    expect(await seqs(foreign, 'issued')).toEqual([]);
  });

  it('a carton a colleague’s COUNT took on paper while it was in this keeper’s hand is a carton, without its name', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 9);
    // №1 is read by his scanner; the colleague types «1 ta», and the books take №1.
    await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 1, 9)] }]), ctx(colleagueId));
    const out = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 2, 8, { boxIds: [lot.boxes[0]!, lot.boxes[8]!] })] }]), ctx());
    expect(out.boxes).toBe(2);
    expect(await seqs(lot, 'issued')).toEqual([1, 2, 9]);
    const how = (await db.execute(sql`
      SELECT b.seq_in_lot AS n, e.manual_reason AS how FROM scan_events e JOIN boxes b ON b.id = e.box_id
       WHERE e.handover_id = ${out.groups[0]!.handoverId}::uuid ORDER BY b.seq_in_lot`)) as unknown as { n: number; how: string }[];
    expect(how.map((row) => [Number(row.n), row.how])).toEqual([
      [2, 'issue_count'],
      [9, 'issue_screen'],
    ]);
  });

  it('…and one a colleague SCANNED out is in the client’s hands, whatever this phone read', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 4);
    await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 1, 4, { boxIds: [lot.boxes[3]!] })] }]), ctx(colleagueId));
    const said = await refusal(issueCargo(press([{ client, lines: [line(lot, lot.truckId, 1, 3, { boxIds: [lot.boxes[3]!] })] }]), ctx()));
    expect(said).toEqual({ code: 'box_not_available', detail: { lotId: lot.lotId, boxIds: lot.boxes[3]! } });
  });

  it('another client’s cargo and cargo with no owner never leave under this code', async () => {
    const client = await mkClient();
    const stranger = await mkClient();
    const theirs = await arrived(stranger, 3);
    const truck = await mkTruck();
    const nobody = await mkLot({ marking: `GS${S}MANIKEN` }, 3);
    await land(nobody, truck);
    expect((await refusal(issueCargo(press([{ client, lines: [line(theirs, theirs.truckId, 1, 3)] }]), ctx()))).code).toBe('wrong_client');
    expect((await refusal(issueCargo(press([{ client, lines: [line(nobody, truck.id, 1, 3)] }]), ctx()))).code).toBe('wrong_client');
    expect([...(await seqs(theirs, 'issued')), ...(await seqs(nobody, 'issued'))]).toEqual([]);
  });

  it('cargo standing at another warehouse is not on this shelf whatever the phone says', async () => {
    const client = await mkClient();
    const truck = await mkTruck(null, W.other);
    const lot = await mkLot(client, 4);
    await land(lot, truck, 1, 4, W.other);
    expect(await refusal(issueCargo(press([{ client, lines: [line(lot, truck.id, 1, 4)] }]), ctx()))).toMatchObject({
      code: 'changed',
      detail: { have: 0 },
    });
    expect(await seqs(lot, 'issued')).toEqual([]);
  });

  it('a walk-in prixod is its own line, «mashinasiz», and goes like the rest', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 5, W.here);
    const facts = await counterFacts(W.here, [client.id]);
    expect(facts.codes[0]!.lines.map((l) => [l.truckId, l.n])).toEqual([[null, 5]]);
    await issueCargo(press([{ client, lines: [line(lot, null, 2, 5)] }]), ctx());
    expect(await seqs(lot, 'issued')).toEqual([1, 2]);
  });
});

describe('one press is one handover however often it is sent', () => {
  it('the same press twice at the same second moves the cartons once', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 90);
    const input = press([{ client, lines: [line(lot, lot.truckId, 45, 90)] }]);
    const both = await Promise.all([issueCargo(input, ctx()), issueCargo(input, ctx()), issueCargo(input, ctx())]);
    expect(both.map((r) => r.replay).sort()).toEqual([false, true, true]);
    expect(new Set(both.map((r) => r.groups[0]!.handoverId)).size).toBe(1);
    expect(both.map((r) => r.boxes)).toEqual([45, 45, 45]);
    expect(await movesOf(lot, 'issued')).toBe(45);
    expect(await handoversOf(client)).toHaveLength(1);
  });

  it('a retry edited meanwhile — another code of the same person — says what was handed and moves nothing', async () => {
    const a = await mkClient();
    const b = await mkClient();
    const lotA = await arrived(a, 10);
    const lotB = await arrived(b, 10);
    const pressId = uuidv4();
    const party = [a.id, b.id];
    await issueCargo(press([{ client: a, lines: [line(lotA, lotA.truckId, 7, 10)] }], { pressId, party }), ctx());
    // The answer was lost; the keeper cleared the first code and typed the second.
    const retry = await issueCargo(press([{ client: b, lines: [line(lotB, lotB.truckId, 3, 10)] }], { pressId, party }), ctx());
    expect(retry.replay).toBe(true);
    expect(retry.groups.map((g) => [g.clientCode, g.boxes])).toEqual([[a.code, 7]]);
    expect(await seqs(lotB, 'issued')).toEqual([]);
    expect(await handoversOf(b)).toEqual([]);
  });

  it('the press of another warehouse is refused, never read back', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 3);
    const input = press([{ client, lines: [line(lot, lot.truckId, 1, 3)] }]);
    await issueCargo(input, ctx());
    expect((await refusal(issueCargo({ ...input, warehouseId: W.other }, ctx()))).code).toBe('press_mismatch');
    expect(await seqs(lot, 'issued')).toEqual([1]);
  });
});

describe('the number the keeper saw', () => {
  it('a colleague handed some out in between: refused with who, when and how many — not a second 45', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 100);
    const before = Date.now();
    await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 45, 100)] }]), ctx(colleagueId));
    const said = await refusal(issueCargo(press([{ client, lines: [line(lot, lot.truckId, 45, 100)] }]), ctx()));
    expect(said).toMatchObject({ code: 'changed', detail: { lotId: lot.lotId, have: 55, by: colleagueName, gave: 45 } });
    expect(Math.abs(new Date(String(said.detail.at)).getTime() - before)).toBeLessThan(60_000);
    expect(await movesOf(lot, 'issued')).toBe(45);
    // Read again and pressed again: the second forty-five are really a second forty-five.
    await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 45, 55)] }]), ctx());
    expect((await seqs(lot, 'issued')).length).toBe(90);
  });

  it('MORE on the shelf than was drawn stops nobody', async () => {
    const client = await mkClient();
    const truck = await mkTruck();
    const lot = await mkLot(client, 8);
    await land(lot, truck, 1, 5);
    await land(lot, truck, 6, 8);
    await issueCargo(press([{ client, lines: [line(lot, truck.id, 5, 5)] }]), ctx());
    expect((await seqs(lot, 'issued')).length).toBe(5);
  });

  it('two phones on one pile: one hands out, the other is told — never twelve of ten', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 10);
    const go = (who: string) =>
      issueCargo(press([{ client, lines: [line(lot, lot.truckId, 6, 10)] }]), ctx(who)).then(
        (r) => ({ ok: true as const, boxes: r.boxes }),
        (err: unknown) => {
          if (err instanceof IssueError) return { ok: false as const, code: err.code, have: err.detail.have };
          throw err;
        },
      );
    const both = await Promise.all([go(actorId), go(colleagueId)]);
    expect(both.filter((r) => r.ok)).toEqual([{ ok: true, boxes: 6 }]);
    expect(both.filter((r) => !r.ok)).toEqual([{ ok: false, code: 'changed', have: 4 }]);
    expect((await seqs(lot, 'issued')).length).toBe(6);
    expect(await movesOf(lot, 'issued')).toBe(6);
  });

  it('two presses over the same two lots in opposite order queue up and never deadlock', async () => {
    const client = await mkClient();
    const one_ = await arrived(client, 40);
    const two = await arrived(client, 40);
    const lines = [line(one_, one_.truckId, 10, 40), line(two, two.truckId, 10, 40)];
    const settled = await Promise.allSettled([
      issueCargo(press([{ client, lines }]), ctx()),
      issueCargo(press([{ client, lines: [...lines].reverse() }]), ctx(colleagueId)),
    ]);
    const lost = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(lost.map((r) => (r.reason as IssueError).code)).toEqual(['changed']);
    expect((await seqs(one_, 'issued')).length + (await seqs(two, 'issued')).length).toBe(20);
  });
});

describe('nobody is asked (1b, 2b)', () => {
  it('a debtor’s cargo goes with no tick; what he owed is written down and the register calls it «free»', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 5);
    await charge(client, 900, { batchId: lot.truckId });
    const facts = await counterFacts(W.here, [client.id]);
    expect(facts.codes[0]!.debtUsd).toBe(900);
    const result = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 5, 5)] }]), ctx());
    const [row] = await handoversOf(client);
    expect([row!.owedUsd, row!.blockingUsd, row!.deferredUsd, row!.deferrals]).toEqual(['900.00', '900.00', '0.00', null]);
    expect([row!.debtOk, row!.priceOk, row!.debtNote]).toEqual([false, false, null]);
    const [listed, ...more] = await releasesOf(client);
    expect(more).toEqual([]);
    expect(listed).toMatchObject({
      handoverId: result.groups[0]!.handoverId,
      kind: 'free',
      approverId: null,
      approverName: null,
      gaveByName: actorName,
      debtUsd: 900,
      leftUsd: 900,
      reason: null,
    });
    const rung = await one<{ n: number }>(sql`SELECT count(*)::int AS n FROM notifications WHERE type = 'DebtReleased'`);
    expect(Number(rung.n)).toBe(0);
    // «Taqiqsiz» is a line of its own in the totals, never an unnamed person's.
    const only = await debtReleases(sight, { ...EVERY, freeOnly: true }, 100_000);
    expect(only.rows.every((r) => r.kind === 'free')).toBe(true);
    expect(only.rows.some((r) => r.clientId === client.id)).toBe(true);
    expect(only.totals.filter((t) => t.free)).toHaveLength(1);
  });

  it('a client who owes nothing, or has an advance, is on no register', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 2);
    await db.execute(sql`
      INSERT INTO client_transactions (id, client_id, type, amount, currency, rate_to_usd, amount_usd, tx_date, created_by)
      VALUES (gen_random_uuid(), ${client.id}::uuid, 'payment', 50, 'USD', 1, 50, ${tashkentDay()}::date, ${actorId}::uuid)`);
    expect((await counterFacts(W.here, [client.id])).codes[0]!.debtUsd).toBe(0);
    await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 2, 2)] }]), ctx());
    expect(Number((await handoversOf(client))[0]!.blockingUsd)).toBeLessThanOrEqual(0);
    expect(await releasesOf(client)).toEqual([]);
  });

  /** «💰 Narxsiz yuk berildi» rows written since, by the client codes they name. */
  async function unpricedRows(codes: string[], since: Date) {
    const rows = (await db.execute(sql`
      SELECT user_id, payload->>'text' AS text FROM notifications
       WHERE type = 'UnpricedIssued' AND created_at >= ${since.toISOString()}::timestamptz`)) as unknown as { user_id: string; text: string }[];
    return rows.filter((row) => codes.some((code) => row.text.includes(code)));
  }
  async function mintAccountant(linked: boolean) {
    const [user] = await db
      .insert(users)
      .values({ phone: `+9989${next()}`, fullName: `Buxgalter ${S}`, passwordHash: 'x', locale: 'uz', active: true })
      .returning({ id: users.id });
    made.users.push(user!.id);
    const [role] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, 'accountant'));
    await db.insert(userRoles).values({ userId: user!.id, roleId: role!.id });
    if (linked) {
      await db.insert(telegramLinks).values({ userId: user!.id, telegramChatId: BigInt(`78${next()}`), status: 'linked', linkedAt: new Date() });
    }
    return user!.id;
  }
  /** Every OTHER accountant's chat is parked for the length of `run`: whom the message reaches is the subject. */
  async function withOnlyTheseLinked<T>(keep: string[], run: () => Promise<T>): Promise<T> {
    const parked = (await db.execute(sql`
      UPDATE telegram_links SET status = 'revoked'
       WHERE status = 'linked' ${keep.length ? sql`AND user_id NOT IN (${list(keep)})` : sql``}
         AND user_id IN (SELECT ur.user_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'accountant')
      RETURNING id`)) as unknown as { id: string }[];
    try {
      return await run();
    } finally {
      if (parked.length) await db.execute(sql`UPDATE telegram_links SET status = 'linked' WHERE id IN (${list(parked.map((r) => r.id))})`);
    }
  }
  async function withGate<T>(value: string, run: () => Promise<T>): Promise<T> {
    const held = await one<{ value: unknown } | undefined>(sql`SELECT value FROM settings WHERE key = 'unpriced_gate_since'`);
    await db.execute(sql`
      INSERT INTO settings (key, value) VALUES ('unpriced_gate_since', ${JSON.stringify(value)}::jsonb)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
    try {
      return await run();
    } finally {
      if (held) await db.execute(sql`UPDATE settings SET value = ${JSON.stringify(held.value)}::jsonb WHERE key = 'unpriced_gate_since'`);
      else await db.execute(sql`DELETE FROM settings WHERE key = 'unpriced_gate_since'`);
    }
  }

  it('unpriced cargo of two codes goes out, and ONE message says so — to the accountant, naming each truck', async () => {
    const accountant = await mintAccountant(true);
    const a = await mkClient();
    const b = await mkClient();
    const priced = await mkClient();
    const truck = await mkTruck('60B777AA');
    const lotA = await arrived(a, 6, truck);
    const lotB = await arrived(b, 4, truck);
    const paid = await arrived(priced, 2, truck);
    await charge(priced, 100, { batchId: truck.id });
    const since = new Date();
    await withGate('2020-01-01', () =>
      withOnlyTheseLinked([accountant], () =>
        issueCargo(
          press([
            { client: a, lines: [line(lotA, truck.id, 6, 6)] },
            { client: b, lines: [line(lotB, truck.id, 3, 4)] },
            { client: priced, lines: [line(paid, truck.id, 2, 2)] },
          ]),
          ctx(),
        ),
      ),
    );
    const rows = await unpricedRows([a.code, b.code], since);
    const mine = rows.filter((row) => row.user_id === accountant);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.text).toContain(`${a.code}: 6 karobka`);
    expect(mine[0]!.text).toContain(`${b.code}: 3 karobka`);
    expect(mine[0]!.text).toContain(`${truck.code} [60B777AA]`);
    expect(mine[0]!.text).toContain(`Berdi: ${actorName}`);
    // Priced cargo in the same press is nobody's news.
    expect(mine[0]!.text).not.toContain(priced.code);
    // His 2b names the accountant: nobody who is not one hears it while one can.
    const roleless = (await db.execute(sql`
      SELECT 1 FROM users u WHERE u.id IN (${list(rows.map((r) => r.user_id))})
        AND NOT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code = 'accountant')`)) as unknown as unknown[];
    expect(roleless).toEqual([]);
    // A replay tells nobody twice — and there is nothing left to tell.
    expect(await seqs(lotB, 'issued')).toEqual([1, 2, 3]);
  });

  it('a prixod split over two trucks: the message names the truck the handed cartons came on, not the other', async () => {
    const accountant = await mintAccountant(true);
    const client = await mkClient();
    const first = await mkTruck();
    const second = await mkTruck();
    const lot = await mkLot(client, 8);
    await land(lot, first, 1, 5);
    await land(lot, second, 6, 8);
    const since = new Date();
    await withGate('2020-01-01', () =>
      withOnlyTheseLinked([accountant], () => issueCargo(press([{ client, lines: [line(lot, second.id, 3, 3)] }]), ctx())),
    );
    const [said] = (await unpricedRows([client.code], since)).filter((row) => row.user_id === accountant);
    // He prices a TRUCK: sent to the first one, whose five still stand here, he prices cargo nobody took.
    expect([said!.text.includes(second.code), said!.text.includes(first.code)]).toEqual([true, false]);
  });

  it('a replayed press does not ring twice', async () => {
    const accountant = await mintAccountant(true);
    const client = await mkClient();
    const lot = await arrived(client, 2);
    const since = new Date();
    const input = press([{ client, lines: [line(lot, lot.truckId, 1, 2)] }]);
    await withGate('2020-01-01', () =>
      withOnlyTheseLinked([accountant], async () => {
        await issueCargo(input, ctx());
        await issueCargo(input, ctx());
      }),
    );
    expect((await unpricedRows([client.code], since)).filter((row) => row.user_id === accountant)).toHaveLength(1);
  });

  it('no accountant has a chat, or the only one pressed it: everybody who reads the reports hears', async () => {
    const deaf = await mintAccountant(false);
    const readers = (
      (await db.execute(sql`
        SELECT DISTINCT ur.user_id AS id FROM user_roles ur
          JOIN role_permissions rp ON rp.role_id = ur.role_id JOIN permissions p ON p.id = rp.permission_id
          JOIN users u ON u.id = ur.user_id AND u.active
         WHERE p.code = 'finance.reports'`)) as unknown as { id: string }[]
    ).map((row) => row.id);
    const owner = await one<{ id: string }>(sql`
      SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
       WHERE r.code = 'super_admin' AND u.active ORDER BY u.created_at LIMIT 1`);
    expect(readers).toContain(owner.id);
    await withOnlyTheseLinked([deaf], async () => {
      expect((await unpricedIssuedAudience(actorId)).sort()).toEqual([...readers].sort());
      const client = await mkClient();
      const lot = await arrived(client, 1);
      const since = new Date();
      await withGate('2020-01-01', () => issueCargo(press([{ client, lines: [line(lot, lot.truckId, 1, 1)] }]), ctx()));
      const told = await unpricedRows([client.code], since);
      expect(told.filter((row) => row.user_id === owner.id)).toHaveLength(1);
    });
    const alone = await mintAccountant(true);
    await withOnlyTheseLinked([alone], async () => {
      expect(await unpricedIssuedAudience(actorId)).toContain(alone);
      expect(await unpricedIssuedAudience(actorId)).not.toContain(owner.id);
      expect((await unpricedIssuedAudience(alone)).sort()).toEqual([...readers, alone].filter((id, i, all) => all.indexOf(id) === i).sort());
    });
  });

  it('cargo from before the accounting day is silent — and an EMPTIED setting tells about every carton', async () => {
    const accountant = await mintAccountant(true);
    const old = await mkClient();
    const lot = await arrived(old, 4);
    await withOnlyTheseLinked([accountant], async () => {
      const since = new Date();
      await withGate(addDays(tashkentDay(), 2), () => issueCargo(press([{ client: old, lines: [line(lot, lot.truckId, 2, 4)] }]), ctx()));
      expect(await unpricedRows([old.code], since)).toEqual([]);
      await withGate('', () => issueCargo(press([{ client: old, lines: [line(lot, lot.truckId, 2, 2)] }]), ctx()));
      const said = (await unpricedRows([old.code], since)).filter((row) => row.user_id === accountant);
      expect(said).toHaveLength(1);
      expect(said[0]!.text).toContain(`${old.code}: 2 karobka`);
    });
  });

  it('a compensated carton found again is NAMED on the screen and still goes', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 3);
    // Lost, paid for, found: the ledger of 0105.
    await db.execute(sql`
      INSERT INTO box_movements (box_id, from_warehouse_id, to_warehouse_id, from_status, to_status, cause, ref_type, actor_id, created_at)
      VALUES (${lot.boxes[0]!}::uuid, ${W.here}::uuid, ${W.here}::uuid, 'ready_for_pickup', 'lost', 'marked_lost', 'manual', ${actorId}::uuid, now() - interval '3 days')`);
    await db.execute(sql`
      INSERT INTO client_transactions (id, client_id, type, amount, currency, rate_to_usd, amount_usd, tx_date, receipt_id, note, created_by, created_at)
      VALUES (gen_random_uuid(), ${client.id}::uuid, 'compensation', 70, 'USD', 1, 70, ${tashkentDay()}::date, ${lot.receiptId}::uuid, 'yo‘qolgan karobka', ${actorId}::uuid, now() - interval '2 days')`);
    expect((await counterFacts(W.here, [client.id])).compensated).toEqual([]);
    await db.execute(sql`
      INSERT INTO box_movements (box_id, from_warehouse_id, to_warehouse_id, from_status, to_status, cause, ref_type, actor_id)
      VALUES (${lot.boxes[0]!}::uuid, ${W.here}::uuid, ${W.here}::uuid, 'lost', 'ready_for_pickup', 'found', 'manual', ${actorId}::uuid)`);
    const number = await one<{ number: string }>(sql`SELECT number FROM receipts WHERE id = ${lot.receiptId}::uuid`);
    expect((await counterFacts(W.here, [client.id])).compensated).toEqual([{ receiptNumber: number.number }]);
    expect((await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 3, 3)] }]), ctx())).boxes).toBe(3);
  });

  it('the counter tells about nobody whose cargo is not here, whatever ids are asked', async () => {
    const elsewhere = await mkClient({ name: 'Boshqa ombor mijozi' });
    const truck = await mkTruck(null, W.other);
    const lot = await mkLot(elsewhere, 2);
    await land(lot, truck, 1, 2, W.other);
    await charge(elsewhere, 5000, { batchId: truck.id });
    const facts = await counterFacts(W.here, [elsewhere.id, uuidv4()]);
    expect(facts).toEqual({ codes: [], trucks: [], compensated: [], today: [] });
    expect(await counterBoxes(W.here, [elsewhere.id])).toEqual([]);
  });
});

describe('«Qaytarish» (5a)', () => {
  /** Ten off a truck and four received at this very counter, all handed over in one press. */
  async function handed(over: { usd?: number } = {}) {
    const client = await mkClient();
    const lot = await arrived(client, 10);
    const walkIn = await mkLot(client, 4, W.here, 'B');
    if (over.usd) await charge(client, over.usd, { batchId: lot.truckId });
    const result = await issueCargo(
      press([{ client, lines: [line(lot, lot.truckId, 10, 10), line(walkIn, null, 4, 4)] }]),
      ctx(),
    );
    const handoverId = result.groups[0]!.handoverId;
    const [row] = await db.select().from(handovers).where(eq(handovers.id, handoverId));
    return { client, lot, walkIn, handoverId, at: row!.createdAt };
  }
  const back = (handoverId: string, lines: { lotId: string; truckId: string | null; n: number; seen: number }[], reason = 'adashib berildi') => ({
    handoverId,
    reason,
    lines,
  });

  it('the keeper takes three back the same day: each carton to the shelf status it left', async () => {
    const h = await handed();
    const out = await returnIssued(
      back(h.handoverId, [
        { lotId: h.lot.lotId, truckId: h.lot.truckId, n: 3, seen: 10 },
        { lotId: h.walkIn.lotId, truckId: null, n: 1, seen: 4 },
      ]),
      ctx(),
      operatorAt(W.here),
    );
    expect(out.boxes).toBe(4);
    // Off a truck it was «tayyor»; received here it had never been anything but «omborda».
    expect(await seqs(h.lot, 'ready_for_pickup')).toHaveLength(3);
    expect(await seqs(h.walkIn, 'in_stock')).toHaveLength(1);
    expect(await seqs(h.lot, 'issued')).toHaveLength(7);
    // Nothing is deleted: ten went out, three came back, both are on record.
    expect([await movesOf(h.lot, 'issued'), await movesOf(h.lot, 'issue_returned')]).toEqual([10, 3]);
    const audit = await one<{ after: { issueReturned: Record<string, unknown> } }>(sql`
      SELECT after FROM audit_log WHERE entity_type = 'handover' AND entity_id = ${h.handoverId}::uuid AND after->'issueReturned' IS NOT NULL`);
    expect(audit.after.issueReturned).toMatchObject({ boxes: 4, of: 14, reason: 'adashib berildi', right: 'same_day' });
    // They stand on the truck's own line again: it did not arrive a second time.
    const lines = (await counterFacts(W.here, [h.client.id])).codes[0]!.lines;
    expect(lines.map((l) => [l.lotId, l.truckId, l.n]).sort()).toEqual(
      [
        [h.lot.lotId, h.lot.truckId, 3],
        [h.walkIn.lotId, null, 1],
      ].sort(),
    );
  });

  it('until midnight in Tashkent it is the keeper’s; from the next day only the admin’s', async () => {
    const h = await handed();
    const midnight = tashkentDayStart(addDays(tashkentDay(h.at), 1));
    const ask = (n: number, seen: number) => back(h.handoverId, [{ lotId: h.lot.lotId, truckId: h.lot.truckId, n, seen }]);
    expect((await refusal(returnIssued(ask(1, 10), ctx(), operatorAt(W.here), midnight))).code).toBe('forbidden');
    expect((await returnIssued(ask(1, 10), ctx(), operatorAt(W.here), new Date(midnight.getTime() - 1))).boxes).toBe(1);
    expect((await returnIssued(ask(2, 9), ctx(), admin, midnight)).boxes).toBe(2);
    // The manager's role is not the admin's, and the day is over for him too.
    const manager: Returner = { ...operatorAt(W.here), permissions: new Set(['scan.issue', 'receipts.void']), roles: ['warehouse_manager'] };
    expect((await refusal(returnIssued(ask(1, 7), ctx(), manager, midnight))).code).toBe('forbidden');
  });

  it('another warehouse’s keeper, a scoped admin elsewhere and somebody who hands nothing out are refused', async () => {
    const h = await handed();
    const ask = back(h.handoverId, [{ lotId: h.lot.lotId, truckId: h.lot.truckId, n: 1, seen: 10 }]);
    const scopedAdmin: Returner = { ...admin, warehouseScoped: true, warehouseIds: [W.other] };
    const reader: Returner = { ...operatorAt(W.here), permissions: new Set(['scan.unload']) };
    for (const who of [operatorAt(W.other), operatorAt(), scopedAdmin, reader]) {
      expect((await refusal(returnIssued(ask, ctx(), who))).code).toBe('forbidden');
    }
    expect((await refusal(returnIssued({ ...ask, handoverId: uuidv4() }, ctx(), admin))).code).toBe('not_found');
    expect(await movesOf(h.lot, 'issue_returned')).toBe(0);
  });

  it('a reason is asked before anything is read, and spaces are not one', async () => {
    const h = await handed();
    for (const reason of ['', '   ', ' a ']) {
      const ask = back(h.handoverId, [{ lotId: h.lot.lotId, truckId: h.lot.truckId, n: 1, seen: 10 }], reason);
      expect((await refusal(returnIssued(ask, ctx(), admin))).code).toBe('reason_required');
    }
  });

  it('the same return twice — one after another, or at one second — comes back once', async () => {
    const h = await handed();
    const ask = back(h.handoverId, [{ lotId: h.lot.lotId, truckId: h.lot.truckId, n: 4, seen: 10 }]);
    const settled = await Promise.allSettled([returnIssued(ask, ctx(), admin), returnIssued(ask, ctx(colleagueId), admin)]);
    expect(settled.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await refusal(returnIssued(ask, ctx(), admin))).toEqual({ code: 'changed', detail: { lotId: h.lot.lotId, have: 6 } });
    expect(await movesOf(h.lot, 'issue_returned')).toBe(4);
    // More than stands under the handover, however honest the «seen», is refused too.
    const greedy = back(h.handoverId, [{ lotId: h.lot.lotId, truckId: h.lot.truckId, n: 7, seen: 6 }]);
    expect((await refusal(returnIssued(greedy, ctx(), admin))).code).toBe('changed');
    // One line posted twice would take the same cartons for two.
    const twice = back(h.handoverId, [greedy.lines[0]!, { ...greedy.lines[0]!, n: 1 }]);
    expect((await refusal(returnIssued(twice, ctx(), admin))).code).toBe('nothing_chosen');
  });

  it('a carton handed out AGAIN belongs to its new handover: the old one can take nothing back', async () => {
    const h = await handed();
    const all = back(h.handoverId, [
      { lotId: h.lot.lotId, truckId: h.lot.truckId, n: 10, seen: 10 },
      { lotId: h.walkIn.lotId, truckId: null, n: 4, seen: 4 },
    ]);
    await returnIssued(all, ctx(), admin);
    const again = await issueCargo(press([{ client: h.client, lines: [line(h.lot, h.lot.truckId, 6, 10)] }]), ctx());
    const second = again.groups[0]!.handoverId;
    expect(second).not.toBe(h.handoverId);
    expect(await refusal(returnIssued(back(h.handoverId, [{ lotId: h.lot.lotId, truckId: h.lot.truckId, n: 1, seen: 6 }]), ctx(), admin))).toEqual({
      code: 'changed',
      detail: { lotId: h.lot.lotId, have: 0 },
    });
    expect([(await handoverActRows(h.handoverId)).length, (await handoverActRows(second)).length]).toEqual([0, 6]);
    expect((await issuedHandovers(h.client.id)).map((row) => row.id)).toEqual([second]);
    // …and it comes back from the new one like from any other.
    await returnIssued(back(second, [{ lotId: h.lot.lotId, truckId: h.lot.truckId, n: 6, seen: 6 }]), ctx(), admin);
    expect(await seqs(h.lot, 'ready_for_pickup')).toHaveLength(10);
  });

  it('cartons that left inside a crate come back loose, on their truck’s line', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 6);
    const crate = await crateUp(client, lot, 1, 3);
    const out = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 3, 3, { crateId: crate.id })] }]), ctx());
    await returnIssued(back(out.groups[0]!.handoverId, [{ lotId: lot.lotId, truckId: lot.truckId, n: 3, seen: 3 }]), ctx(), admin);
    expect((await counterFacts(W.here, [client.id])).codes[0]!.lines.map((l) => [l.truckId, l.crateId, l.n])).toEqual([[lot.truckId, null, 6]]);
  });

  it('cargo returned to a SENDER is not this door’s', async () => {
    const lot = await mkLot({ marking: `QM${S}` }, 1);
    const id = uuidv4();
    await db.execute(sql`
      INSERT INTO handovers (id, receipt_id, warehouse_id, kind, person_name, person_phone, created_by)
      VALUES (${id}::uuid, ${lot.receiptId}::uuid, ${W.cn}::uuid, 'returned_to_sender', 'Yuboruvchi', '', ${actorId}::uuid)`);
    expect((await refusal(returnIssued(back(id, [{ lotId: lot.lotId, truckId: null, n: 1, seen: 1 }]), ctx(), admin))).code).toBe('not_found');
  });

  it('a PART returned: every reader counts what is still in the client’s hands', async () => {
    const h = await handed({ usd: 300 });
    await returnIssued(back(h.handoverId, [{ lotId: h.lot.lotId, truckId: h.lot.truckId, n: 4, seen: 10 }]), ctx(), operatorAt(W.here));

    // The act, printed again.
    const paper = await handoverActRows(h.handoverId);
    expect(paper).toHaveLength(10);
    expect(actLines(paper).map((row) => [row.row.letter, row.n])).toEqual([
      ['A', 6],
      ['B', 4],
    ]);
    // The customer's own history, and the truck's leg under it.
    const [history] = await issuedHandovers(h.client.id);
    expect(history!.lots.map((lot) => [lot.letter, lot.n, lot.weightKg])).toEqual([
      ['A', 6, 60],
      ['B', 4, 40],
    ]);
    expect(history!.legs.map((leg) => leg.n)).toEqual([6]);
    // «Yukingiz berildi», not sent yet, says the ten.
    const push = await issuedFacts(h.client.id, h.handoverId);
    expect('skip' in push ? push.skip : [push.boxCount, push.leftHere]).toEqual([10, 4]);
    // It went out on debt all the same: the register and the lenta keep it.
    expect((await releasesOf(h.client)).map((row) => row.handoverId)).toEqual([h.handoverId]);
    const entry = (await clientFeed(h.client.id, { money: true })).find((item) => item.kind === 'handover')!;
    expect([entry.meta.gone, entry.meta.debtOverride]).toEqual([false, true]);
    // «Berilganlar».
    const [row] = await handedOver(W.here, { handoverId: h.handoverId }, operatorAt(W.here));
    expect([row!.boxes, row!.returned, row!.right]).toEqual([14, 4, 'same_day']);
    expect(row!.lines.map((l) => [l.letter, l.issued, l.returned, l.standing]).sort()).toEqual([
      ['A', 10, 4, 6],
      ['B', 4, 0, 4],
    ]);
    expect(row!.returns).toMatchObject([{ byName: actorName, boxes: 4, reason: 'adashib berildi' }]);
    // «Bugun berilgan» under the name.
    expect((await counterFacts(W.here, [h.client.id])).today).toMatchObject([{ clientId: h.client.id, byName: actorName, boxes: 10 }]);
  });

  it('EVERYTHING returned: the handover handed nothing — no history, no register, no message, no visit', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 12);
    // A real visit first: it is what the waiting clock must fall back to.
    const visit = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 2, 12)] }]), ctx());
    await db.execute(sql`UPDATE handovers SET created_at = now() - interval '3 hours' WHERE id = ${visit.groups[0]!.handoverId}::uuid`);
    const [first] = await db.select().from(handovers).where(eq(handovers.id, visit.groups[0]!.handoverId));
    await charge(client, 450, { batchId: lot.truckId });
    const wrong = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 5, 10)] }]), ctx());
    const id = wrong.groups[0]!.handoverId;
    const clock = async () =>
      (
        await uncollectedCargo(db, { asOf: new Date(), minDays: 0, ownerId: undefined, warehouseIds: undefined, clientIds: [client.id] })
      ).rows[0]!;
    expect((await clock()).lastPickupAt!.getTime()).toBeGreaterThan(first!.createdAt.getTime());
    expect((await releasesOf(client)).map((row) => row.handoverId)).toEqual([id]);

    // In two parts, as a keeper finds them: gone only when the last one is back.
    await returnIssued(back(id, [{ lotId: lot.lotId, truckId: lot.truckId, n: 2, seen: 5 }]), ctx(), admin);
    expect((await releasesOf(client)).map((row) => row.handoverId)).toEqual([id]);
    await returnIssued(back(id, [{ lotId: lot.lotId, truckId: lot.truckId, n: 3, seen: 3 }]), ctx(), admin);

    expect(await handoverActRows(id)).toEqual([]);
    expect((await issuedHandovers(client.id)).map((row) => row.id)).toEqual([visit.groups[0]!.handoverId]);
    expect(await issuedFacts(client.id, id)).toEqual({ skip: 'nothing_issued' });
    expect(await releasesOf(client)).toEqual([]);
    const entries = (await clientFeed(client.id, { money: true })).filter((item) => item.kind === 'handover');
    expect(entries.map((item) => [item.id === `hv-${id}`, item.meta.gone, item.meta.debtOverride]).sort()).toEqual([
      [false, false, false],
      [true, true, false],
    ]);
    const after = await clock();
    expect(after.boxes).toBe(10);
    expect(after.lastPickupAt!.getTime()).toBe(first!.createdAt.getTime());
    // «Berilganlar» still shows it — that a mistake was made and undone is the day's own fact.
    const [row] = await handedOver(W.here, { handoverId: id }, admin);
    expect([row!.boxes, row!.returned, row!.lines[0]!.standing]).toEqual([5, 5, 0]);
    // The first visit's two are all that is «today's» — counted out three hours ago or yesterday near midnight.
    expect((await counterFacts(W.here, [client.id])).today.some((t) => t.boxes === 5)).toBe(false);
  });

  it('«Berilganlar» finds a handover by day, by code and by who took it — and only this warehouse’s', async () => {
    const h = await handed();
    const day = tashkentDay(h.at);
    const seen = async (ask: Parameters<typeof handedOver>[1], wh = W.here) =>
      (await handedOver(wh, ask, admin)).some((row) => row.id === h.handoverId);
    expect(await seen({ day })).toBe(true);
    expect(await seen({ day: addDays(day, -1) })).toBe(false);
    expect(await seen({ day: addDays(day, 1) })).toBe(false);
    expect(await seen({ query: h.client.code.toLowerCase() })).toBe(true);
    expect(await seen({ query: 'bobur olu' })).toBe(true);
    expect(await seen({ query: '%' })).toBe(false);
    expect(await seen({ handoverId: h.handoverId }, W.other)).toBe(false);
  });
});

describe('a stocktake over a lot part of which was counted out', () => {
  it('writes none of it off, whatever the rest is waiting for — a shelf, a plan, a truck', async () => {
    /** №7-10 are in the client's shop and the books do not know it: «lost» is a loss nobody had (review cargo-2). */
    for (const status of ['ready_for_pickup', 'planned', 'loading']) {
      const client = await mkClient();
      const lot = await arrived(client, 10);
      await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 4, 10)] }]), ctx());
      if (status !== 'ready_for_pickup') {
        const onto = await mkTruck();
        await db.execute(sql`
          INSERT INTO box_movements (box_id, from_warehouse_id, to_warehouse_id, from_status, to_status, cause, ref_type, ref_id, actor_id)
          SELECT id, ${W.here}::uuid, ${W.here}::uuid, 'ready_for_pickup', ${status}, 'plan_approved', 'batch', ${onto.id}::uuid, ${actorId}::uuid
            FROM boxes WHERE lot_id = ${lot.lotId}::uuid AND status = 'ready_for_pickup'`);
        await db.execute(sql`UPDATE boxes SET status = ${status}, current_batch_id = ${onto.id}::uuid WHERE lot_id = ${lot.lotId}::uuid AND status = 'ready_for_pickup'`);
      }
      const done = await reconcileInventory(
        { warehouseId: W.here, foundHereCodes: [], lostBoxIds: lot.boxes.slice(6), scannedCount: 0 },
        { canMarkLost: true },
        ctx(),
      );
      expect([status, await seqs(lot, 'lost'), await seqs(lot, status)]).toEqual([status, [], range(5, 10)]);
      if (status !== 'loading') expect(done.countKept).toHaveLength(4);
    }
  });
});

describe('a return beside a press', () => {
  const all = (handoverId: string, lot: { lotId: string; truckId: string }, n: number, seen = n) => ({
    handoverId,
    reason: 'adashib berildi',
    lines: [{ lotId: lot.lotId, truckId: lot.truckId, n, seen }],
  });

  it('one keeper takes cartons back while another hands the rest out: both land, no carton twice', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 60);
    const first = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 30, 60)] }]), ctx());
    const [out, back] = await Promise.all([
      issueCargo(press([{ client, lines: [line(lot, lot.truckId, 20, 30)] }]), ctx(colleagueId)),
      returnIssued(all(first.groups[0]!.handoverId, lot, 10, 30), ctx(), admin),
    ]);
    expect([out.boxes, back.boxes]).toEqual([20, 10]);
    expect([(await seqs(lot, 'issued')).length, (await seqs(lot, 'ready_for_pickup')).length]).toEqual([40, 20]);
  });

  it('a line of another truck, or of a lot the handover never held, brings nothing back', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 3);
    const other = await arrived(client, 3);
    const out = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 3, 3)] }]), ctx());
    const id = out.groups[0]!.handoverId;
    for (const wrong of [
      { lotId: lot.lotId, truckId: null, n: 1, seen: 3 },
      { lotId: lot.lotId, truckId: other.truckId, n: 1, seen: 3 },
      { lotId: other.lotId, truckId: other.truckId, n: 1, seen: 3 },
    ]) {
      expect(await refusal(returnIssued({ handoverId: id, reason: 'xato', lines: [wrong] }, ctx(), admin))).toMatchObject({ code: 'changed', detail: { have: 0 } });
    }
    expect((await seqs(lot, 'issued')).length).toBe(3);
  });

  it('a handover brought back whole is not the reason the shelf went down', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 10);
    const out = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 4, 10)] }]), ctx(colleagueId));
    await returnIssued(all(out.groups[0]!.handoverId, lot, 4), ctx(), admin);
    // Ten stand here again; then the stocktake writes one off.
    await reconcileInventory({ warehouseId: W.here, foundHereCodes: [], lostBoxIds: [lot.boxes[9]!], scannedCount: 0 }, { canMarkLost: true }, ctx());
    const said = await refusal(issueCargo(press([{ client, lines: [line(lot, lot.truckId, 10, 10)] }]), ctx()));
    expect([said.code, said.detail.have]).toEqual(['changed', 9]);
    // «Jasur 14:05 da 4 ta bergan — endi 9 ta bor» sends the keeper to a man who gave nothing.
    expect(said.detail.by).toBeUndefined();
  });

  it('a press whose answer was lost, undone on «Berilganlar» and pressed again does not claim the cartons are gone', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 5);
    // No answer reached the phone, so it still holds the press id (sessionStorage).
    const input = press([{ client, lines: [line(lot, lot.truckId, 5, 5)] }]);
    await issueCargo(input, ctx());
    await returnIssued(all(handoverIdOf(input.pressId, client.id), lot, 5), ctx(), operatorAt(W.here));
    // He types the right number and presses: «5 karobka berilgan» would send the
    // client home without them — the books have all five on the shelf.
    const again = { ...input, groups: [{ clientId: client.id, lines: [line(lot, lot.truckId, 3, 5)] }] };
    expect((await refusal(issueCargo(again, ctx()))).code).toBe('press_undone');
    expect(await seqs(lot, 'issued')).toEqual([]);
    // The spent id is dropped by the phone: the next press is a new one.
    expect((await issueCargo({ ...again, pressId: uuidv4() }, ctx())).boxes).toBe(3);
  });

  it('…and brought back in part, it says what is still out', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 6);
    const input = press([{ client, lines: [line(lot, lot.truckId, 5, 6)] }]);
    await issueCargo(input, ctx());
    await returnIssued({ handoverId: handoverIdOf(input.pressId, client.id), reason: 'ortiqcha', lines: [{ lotId: lot.lotId, truckId: lot.truckId, n: 2, seen: 5 }] }, ctx(), admin);
    expect(await issueCargo(input, ctx())).toMatchObject({ replay: true, boxes: 3 });
  });

  it('the cartons a scanner read stay with the client: a count goes back first', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 9);
    // №8 and №9 were in the keeper's hands; №1-3 are the books' pick.
    const out = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 5, 9, { boxIds: [lot.boxes[7]!, lot.boxes[8]!] })] }]), ctx());
    await returnIssued({ handoverId: out.groups[0]!.handoverId, reason: 'ortiqcha', lines: [{ lotId: lot.lotId, truckId: lot.truckId, n: 3, seen: 5 }] }, ctx(), admin);
    // The act prints №8 and №9 by their codes: taken back, it would list cartons standing here.
    expect(await seqs(lot, 'issued')).toEqual([8, 9]);
  });
});

describe('who is at the counter', () => {
  it('one screen a person: codes by the person record and by a shared phone, trucks as chips, markings as links', async () => {
    const person = await one<{ id: string }>(sql`
      INSERT INTO crm_people (id, name, phones, created_by) VALUES (gen_random_uuid(), ${`Yolchi ${S}`}, '["+998 90 700-11-22"]'::jsonb, ${actorId}::uuid) RETURNING id`);
    made.people.push(person.id);
    const own = `97${S}1`;
    const a = await mkClient({ personId: person.id, phones: ['+998 90 700-11-22'], name: 'Yolchi A' });
    const b = await mkClient({ phones: ['90 700 11 22'], name: 'Yolchining ukasi' });
    const c = await mkClient({ phones: [`+998${own}`], name: 'Sobir aka' });
    const d = await mkClient({ phones: [own], name: 'Sobir  AKA' });
    const e = await mkClient({ phones: [`+998 ${own}`], name: 'Boshqa odam' });
    const away = await mkClient({ phones: [`+998${own}`], name: 'Sobir aka' });
    const older = await mkTruck('01A123BC');
    const newer = await mkTruck();
    const lots = [await arrived(a, 7, older), await arrived(b, 2, older), await arrived(c, 3, newer), await arrived(d, 1, newer), await arrived(e, 1, newer)];
    await db.execute(sql`
      UPDATE box_movements SET created_at = created_at - interval '2 days'
       WHERE box_id IN (SELECT id FROM boxes WHERE lot_id IN (${list([lots[0]!.lotId, lots[1]!.lotId])}))`);
    const elsewhere = await mkLot(away, 5);
    await land(elsewhere, await mkTruck(null, W.other), 1, 5, W.other);
    const marking = `GS${S}LAMPA`;
    const nobody = await mkLot({ marking }, 2);
    await land(nobody, newer);

    const all = await issueParties(W.here);
    const partyOf = (client: Client) => all.parties.find((p) => p.codes.some((code) => code.clientId === client.id));
    // The brother's code has no person record: his phone leads to exactly one.
    const yolchi = partyOf(a)!;
    expect(yolchi.name).toBe(`Yolchi ${S}`);
    expect(yolchi.codes.map((code) => [code.code, code.boxes])).toEqual([
      [a.code, 7],
      [b.code, 2],
    ]);
    // …but nobody grouped them by hand, so nothing fills both codes at once.
    expect([yolchi.sure, yolchi.boxes]).toEqual([false, 9]);
    // Three cards on one number, one of them a stranger's name: one screen, not «sure».
    expect(partyOf(c)!.codes.map((code) => code.clientId).sort()).toEqual([c.id, d.id, e.id].sort());
    expect(partyOf(c)!.sure).toBe(false);
    expect(partyOf(away)).toBeUndefined();
    // The chips, newest landing first, each with its plate and its cartons HERE (the unclaimed two are not a customer's).
    const chips = all.trucks.filter((t) => [older.id, newer.id].includes(t.id));
    expect(chips.map((t) => [t.code, t.plate, t.boxes])).toEqual([
      [newer.code, null, 5],
      [older.code, '01A123BC', 9],
    ]);
    expect(all.unclaimed.filter((row) => row.marking === marking)).toEqual([{ receiptId: nobody.receiptId, marking, boxes: 2 }]);
    expect(all.parties.some((p) => p.codes.some((code) => code.code === marking))).toBe(false);

    // Emptied, the person leaves the list; brought back, he is on it again.
    const pressAll = press([{ client: c, lines: [line(lots[2]!, newer.id, 3, 3)] }]);
    await issueCargo(pressAll, ctx());
    const after = await issueParties(W.here);
    expect(after.parties.some((p) => p.codes.some((code) => code.clientId === c.id))).toBe(false);
    await returnIssued({ handoverId: handoverIdOf(pressAll.pressId, c.id), reason: 'qaytdi', lines: [{ lotId: lots[2]!.lotId, truckId: newer.id, n: 3, seen: 3 }] }, ctx(), admin);
    expect((await issueParties(W.here)).parties.some((p) => p.codes.some((code) => code.clientId === c.id))).toBe(true);
  });

  it('a placeholder number on many cards of the BOOK joins nobody, though two of them stand here', async () => {
    const placeholder = `+99899${S}9`;
    const cards: Client[] = [];
    for (let i = 0; i < 9; i += 1) cards.push(await mkClient({ phones: [placeholder] }));
    await arrived(cards[0]!, 1);
    await arrived(cards[1]!, 1);
    const { parties } = await issueParties(W.here);
    const mine = parties.filter((p) => p.codes.some((code) => [cards[0]!.id, cards[1]!.id].includes(code.clientId)));
    expect(mine.map((p) => p.codes.length)).toEqual([1, 1]);
  });

  it('the scanner’s cartons: what stands here, and the numbers a COUNT already gave away', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 5);
    await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 1, 5, { boxIds: [lot.boxes[4]!] })] }]), ctx());
    await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 2, 4)] }]), ctx());
    const met = await counterBoxes(W.here, [client.id]);
    // №1-2 went by a count (the client may have carried others away); №5 was in a hand and is really gone.
    expect(met.map((box) => [box.seq, box.out])).toEqual([
      [1, true],
      [2, true],
      [3, false],
      [4, false],
    ]);
  });
});

describe('the stocktake and a lot counted out in part', () => {
  const missed = (lot: Lot, ids: string[]) =>
    reconcileInventory({ warehouseId: W.here, foundHereCodes: [], lostBoxIds: ids, scannedCount: 0 }, { canMarkLost: true }, ctx()).then(async (r) => ({
      lost: r.lost.length,
      kept: r.countKept.length,
      inBooks: (await seqs(lot, 'lost')).length,
    }));

  it('no carton of it is written off: which numbers left is nobody’s knowledge', async () => {
    const client = await mkClient();
    const lot = await arrived(client, 10);
    const out = await issueCargo(press([{ client, lines: [line(lot, lot.truckId, 4, 10)] }]), ctx());
    const flags = (await inventorySnapshot(W.here)).boxes.filter((box) => box.lotId === lot.lotId);
    expect([flags.length, flags.every((box) => box.countMoved)]).toEqual([6, true]);
    // The manager ticks two «not scanned» all the same — the service keeps them and says so.
    expect(await missed(lot, [lot.boxes[8]!, lot.boxes[9]!])).toEqual({ lost: 0, kept: 2, inBooks: 0 });
    // All four back on the shelf: every number is accounted for again, and a miss is a miss.
    await returnIssued({ handoverId: out.groups[0]!.handoverId, reason: 'qaytdi', lines: [{ lotId: lot.lotId, truckId: lot.truckId, n: 4, seen: 4 }] }, ctx(), admin);
    expect((await inventorySnapshot(W.here)).boxes.filter((box) => box.lotId === lot.lotId).some((box) => box.countMoved)).toBe(false);
    expect(await missed(lot, [lot.boxes[9]!])).toEqual({ lost: 1, kept: 0, inBooks: 1 });
  });

  it('a lot handed out by SCAN alone, or untouched, is judged as it always was', async () => {
    const client = await mkClient();
    const scanned = await arrived(client, 4);
    const untouched = await arrived(client, 2);
    await issueCargo(press([{ client, lines: [line(scanned, scanned.truckId, 1, 4, { boxIds: [scanned.boxes[1]!] })] }]), ctx());
    expect(await missed(scanned, [scanned.boxes[3]!])).toEqual({ lost: 1, kept: 0, inBooks: 1 });
    expect(await missed(untouched, [untouched.boxes[0]!])).toEqual({ lost: 1, kept: 0, inBooks: 1 });
  });

  it('counted out at ANOTHER warehouse says nothing about the cartons standing here', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 6);
    const there = await mkTruck(null, W.other);
    await land(lot, there, 1, 3, W.other);
    await land(lot, await mkTruck(), 4, 6);
    await issueCargo(press([{ client, lines: [line(lot, there.id, 2, 3)] }], { warehouseId: W.other }), ctx());
    expect(await missed(lot, [lot.boxes[5]!])).toEqual({ lost: 1, kept: 0, inBooks: 1 });
  });
});

describe('the cartons have one writer', () => {
  it('nothing this file did left a carton issued twice or out of step with its last movement', async () => {
    const wrong = (await db.execute(sql`
      SELECT b.id FROM boxes b
        JOIN receipt_lots l ON l.id = b.lot_id
        JOIN LATERAL (SELECT to_status FROM box_movements m WHERE m.box_id = b.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) last ON true
       WHERE l.receipt_id IN (${list(made.receipts)}) AND last.to_status <> b.status`)) as unknown as unknown[];
    expect(wrong).toEqual([]);
    const twice = (await db.execute(sql`
      SELECT m.box_id FROM box_movements m
       WHERE m.cause = 'issued' AND m.box_id IN (SELECT b.id FROM boxes b JOIN receipt_lots l ON l.id = b.lot_id WHERE l.receipt_id IN (${list(made.receipts)}))
       GROUP BY m.box_id
      HAVING count(*) - (SELECT count(*) FROM box_movements r WHERE r.box_id = m.box_id AND r.cause = 'issue_returned') > 1`)) as unknown as unknown[];
    expect(twice).toEqual([]);
    // A carton in a customer's car is in no crate of ours.
    const crated = await one<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM boxes b JOIN receipt_lots l ON l.id = b.lot_id
       WHERE l.receipt_id IN (${list(made.receipts)}) AND b.status = 'issued' AND b.crate_id IS NOT NULL`);
    expect(Number(crated.n)).toBe(0);
  });
});
