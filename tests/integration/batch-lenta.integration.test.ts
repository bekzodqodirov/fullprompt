import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeAudit } from '@/modules/platform/audit/service';
import { db, pgClient } from '@/modules/platform/db/client';
import { attachments, batches, batchNotes, clients, clientTransactions, costEntries, costTypes, users, warehouses } from '@/modules/platform/db/schema';
import { decideAttachmentRead } from '@/modules/wms/attachments/access';
import { loadBatchHead } from '@/modules/wms/batches/card-head';
import { batchHistory } from '@/modules/wms/batches/lenta';
import { addNote, deleteNote, notesFor, pinNote, type NoteActor } from '@/modules/wms/lenta/notes';

/** «Lenta» against a real database (docs/PARTIYA-LENTA.md): who writes, who deletes, and whose money the history tells. */

const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const made = { warehouses: [] as string[], users: [] as string[], truck: '', client: '' };
let wh = { origin: '', dest: '', other: '' };
let ids = { author: '', colleague: '' };

const actor = (id: string, permissions: string[], over: Partial<NoteActor> = {}): NoteActor => ({
  id, fullName: 'Lenta', roles: [], permissions: new Set(permissions), warehouseScoped: false, warehouseIds: [], ...over,
});
const logist = () => actor(ids.author, ['plans.manage', 'costs.enter_batch']);
const keeper = (warehouseId: string) => actor(ids.colleague, ['scan.load', 'scan.unload'], { warehouseScoped: true, warehouseIds: [warehouseId] });
const seller = () => actor(ids.colleague, ['batches.view', 'crm.leads', 'clients.view_own']);

beforeAll(async () => {
  for (const [key, country] of [['origin', 'CN'], ['dest', 'UZ'], ['other', 'CN']] as const) {
    const [w] = await db
      .insert(warehouses)
      .values({ code: `L${key.slice(0, 2)}${SFX}`, name: `Lenta ${key}`, country, type: country === 'CN' ? 'origin' : 'distribution', timezone: 'Asia/Tashkent', batchPrefix: `L${key.slice(0, 2)}${SFX}` })
      .returning({ id: warehouses.id });
    wh = { ...wh, [key]: w!.id };
    made.warehouses.push(w!.id);
  }
  for (const key of ['author', 'colleague'] as const) {
    const [u] = await db
      .insert(users)
      .values({ fullName: `Lenta ${key} ${SFX}`, phone: `+99871${String(Date.now()).slice(-6)}${made.users.length}`, passwordHash: 'x' })
      .returning({ id: users.id });
    ids = { ...ids, [key]: u!.id };
    made.users.push(u!.id);
  }
  const [b] = await db
    .insert(batches)
    .values({ code: `LENTA-${SFX}`, status: 'forming', originWarehouseId: wh.origin, destWarehouseId: wh.dest, createdBy: ids.author })
    .returning({ id: batches.id });
  made.truck = b!.id;
  const [c] = await db.insert(clients).values({ clientCode: `LN${SFX}`, name: 'Lenta mijoz' }).returning({ id: clients.id });
  made.client = c!.id;
  const [type] = await db.select({ id: costTypes.id }).from(costTypes).orderBy(asc(costTypes.code)).limit(1);
  // One press of the grid: two prixods' worth of one bill.
  const createdAt = new Date('2026-12-01T10:00:05Z');
  await db.insert(costEntries).values(
    ['120.00', '30.50'].map((amount) => ({
      scope: 'batch', scopeId: made.truck, batchId: made.truck, costTypeId: type!.id, amount, currency: 'USD',
      allocationBasis: 'volume', costDate: '2026-12-01', enteredBy: ids.author, createdAt,
    })) as (typeof costEntries.$inferInsert)[],
  );
  await db.insert(clientTransactions).values({
    clientId: made.client, type: 'charge', amount: '777.00', currency: 'USD', rateToUsd: '1', amountUsd: '777.00', batchId: made.truck,
    txDate: '2026-12-01', createdBy: ids.author,
  } as typeof clientTransactions.$inferInsert);
});

afterAll(async () => {
  await db.delete(attachments).where(eq(attachments.entityId, made.truck));
  await db.delete(clientTransactions).where(eq(clientTransactions.batchId, made.truck));
  await db.delete(costEntries).where(eq(costEntries.batchId, made.truck));
  await db.delete(batchNotes).where(eq(batchNotes.batchId, made.truck));
  await db.delete(batches).where(eq(batches.id, made.truck));
  await db.delete(clients).where(eq(clients.id, made.client));
  // The audit log keeps their names (audit_log refuses DELETE).
  await db.update(users).set({ active: false }).where(inArray(users.id, made.users));
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, made.warehouses));
  await pgClient.end();
});

const truck = () => ({ kind: 'batch' as const, id: made.truck });
const historyFor = async (id: string, ...permissions: string[]) => batchHistory((await loadBatchHead(made.truck))!, { id, permissions: new Set(permissions) });
const history = (...permissions: string[]) => historyFor(ids.author, ...permissions);

describe('a note', () => {
  it('is written by the office and by both warehouses; a third warehouse, a seller and a reader of reports are refused', async () => {
    const note = (who: NoteActor, body = 'yozuv') => addNote(who, { id: randomUUID(), owner: truck(), body });
    expect(await note(logist())).toEqual({ ok: true });
    expect(await note(keeper(wh.origin))).toEqual({ ok: true });
    expect(await note(keeper(wh.dest))).toEqual({ ok: true });
    expect(await note(keeper(wh.other))).toEqual({ ok: false, error: 'not_found' });
    expect(await note(seller())).toEqual({ ok: false, error: 'forbidden' });
    expect(await note(actor(ids.colleague, ['finance.reports', 'reports.all_warehouses']))).toMatchObject({ ok: false });
    expect(await note(logist(), '  \n ')).toEqual({ ok: false, error: 'empty' });
    expect(await note(logist(), 'a'.repeat(4001))).toEqual({ ok: false, error: 'too_long' });
    expect(await notesFor(truck())).toHaveLength(3);
  });

  it('pressed twice over a lost answer stands once', async () => {
    const id = randomUUID();
    const press = () => addNote(logist(), { id, owner: truck(), body: 'ikki marta' });
    expect(await press()).toEqual({ ok: true });
    expect(await press()).toEqual({ ok: true });
    expect((await notesFor(truck()))!.filter((n) => n.body === 'ikki marta')).toHaveLength(1);
  });

  it('is pinned by a colleague, deleted only by its author or an admin, and the deletion leaves who and never what', async () => {
    const id = randomUUID();
    await addNote(logist(), { id, owner: truck(), body: `maxfiy ${SFX}` });
    expect(await pinNote(keeper(wh.origin), { id, pinned: true })).toEqual({ ok: true });
    expect((await notesFor(truck()))!.find((n) => n.id === id)!.pinnedAt).not.toBeNull();
    expect(await deleteNote(keeper(wh.origin), id, {})).toEqual({ ok: false, error: 'forbidden' });
    expect(await deleteNote(actor(ids.colleague, ['plans.manage'], { roles: ['admin'] }), id, {})).toEqual({ ok: true });
    expect((await notesFor(truck()))!.some((n) => n.id === id)).toBe(false);
    const lines = await history();
    expect(lines.find((l) => l.key === 'noteDeleted')).toMatchObject({ actorName: `Lenta colleague ${SFX}`, params: { author: `Lenta author ${SFX}` } });
    expect(JSON.stringify(lines)).not.toContain(`maxfiy ${SFX}`);
  });
});

describe('the history', () => {
  it('begins at the opening and names a reroute’s warehouses', async () => {
    await writeAudit(db, { actorId: ids.author }, {
      action: 'update', entityType: 'batch', entityId: made.truck,
      before: { destWarehouseId: wh.other }, after: { destWarehouseId: wh.dest, reason: 'yo‘l yopiq' },
    });
    const lines = await history();
    expect(lines.at(-1)).toMatchObject({ key: 'opened', actorName: `Lenta author ${SFX}` });
    expect(lines.find((l) => l.key === 'rerouted')).toMatchObject({ params: { from: `Lot${SFX}`, to: `Lde${SFX}` }, note: 'yo‘l yopiq' });
  });

  it('tells each reader only the money the card already shows them (his 1.2 a)', async () => {
    const keys = async (...p: string[]) => (await history(...p)).filter((l) => l.key === 'cost' || l.key === 'price').map((l) => l.key).sort();
    expect(await keys('scan.load', 'scan.unload')).toEqual([]);
    expect(await keys('plans.manage', 'costs.enter_batch')).toEqual(['cost']);
    expect(await keys('finance.manage', 'finance.view', 'finance.reports', 'costs.enter_batch')).toEqual(['cost', 'price']);
    // The two rows of one press are one line with their sum.
    expect((await history('costs.enter_batch')).find((l) => l.key === 'cost')!.params.amount).toBe('150.5 USD');
  });

  it('a VED reads the sum he typed and only the TYPE of a colleague’s bill, as on «Xarajatlar»', async () => {
    const ved = ['ved.docs', 'costs.enter_batch', 'finance.manage'];
    const foreign = await historyFor(ids.colleague, ...ved);
    expect(foreign.filter((l) => l.key === 'cost')).toEqual([]);
    expect(foreign.find((l) => l.key === 'costHidden')).toBeDefined();
    expect(JSON.stringify(foreign)).not.toContain('150.5');
    expect((await historyFor(ids.author, ...ved)).find((l) => l.key === 'cost')!.params.amount).toBe('150.5 USD');
  });
});

it('a truck’s file is read by the tab’s readers and not by a seller who can open the truck', async () => {
  const [file] = await db
    .insert(attachments)
    .values({ entityType: 'batch', entityId: made.truck, kind: 'file', fileName: 'cmr.pdf', contentType: 'application/pdf', sizeBytes: 1, storageKey: `lenta/${SFX}`, uploadedBy: ids.author } as typeof attachments.$inferInsert)
    .returning();
  const read = async (who: NoteActor) => (await decideAttachmentRead({ ...who, permissions: new Set(who.permissions) }, file!)).allow;
  expect(await read(keeper(wh.dest))).toBe(true);
  expect(await read(actor(ids.colleague, ['ved.docs']))).toBe(true);
  expect(await read(seller())).toBe(false);
  expect(await read(keeper(wh.other))).toBe(false);
});
