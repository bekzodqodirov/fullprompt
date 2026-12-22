import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, ne } from 'drizzle-orm';
import { db, pgClient } from '@/modules/platform/db/client';
import { batches, clients, handovers, users, warehouses } from '@/modules/platform/db/schema';
import { batchFileName, handoverActFileName } from '@/modules/wms/documents/file-name';

/** 7.3 (the owner, 2026-12-22): a file says which truck or which client it is about. */
const TAG = `FN${Date.now().toString(36).toUpperCase()}`;
const batchIds: string[] = [];
let clientId = '';
let handoverId = '';

beforeAll(async () => {
  const [wh] = await db.select().from(warehouses).where(eq(warehouses.timezone, 'Asia/Tashkent')).limit(1);
  const [other] = await db.select().from(warehouses).where(ne(warehouses.id, wh!.id)).limit(1);
  const [user] = await db.select().from(users).limit(1);
  for (const [code, vehiclePlate] of [
    [`${TAG}-1`, ' 01A123BC '],
    [`${TAG}-2`, null],
    [`${TAG}-3`, `${TAG}-3`],
  ] as const) {
    const [row] = await db
      .insert(batches)
      .values({ code, vehiclePlate, originWarehouseId: wh!.id, destWarehouseId: other!.id, createdBy: user!.id })
      .returning({ id: batches.id });
    batchIds.push(row!.id);
  }
  const [client] = await db.insert(clients).values({ clientCode: TAG, name: 'Fayl nomi' }).returning();
  clientId = client!.id;
  const [handover] = await db
    .insert(handovers)
    .values({
      clientId,
      warehouseId: wh!.id,
      kind: 'issued_to_client',
      personName: 'x',
      personPhone: '',
      createdBy: user!.id,
      // 01:30 on the 6th in Tashkent, still the 5th in UTC.
      createdAt: new Date('2026-03-05T20:30:00Z'),
    })
    .returning({ id: handovers.id });
  handoverId = handover!.id;
});

afterAll(async () => {
  if (handoverId) await db.delete(handovers).where(eq(handovers.id, handoverId));
  if (batchIds.length) await db.delete(batches).where(inArray(batches.id, batchIds));
  if (clientId) await db.delete(clients).where(eq(clients.id, clientId));
  await pgClient.end();
});

describe('document file names', () => {
  it('a truck’s file carries its code and its plate', async () => {
    expect(await batchFileName(batchIds[0]!, 'invoys', 'xlsx')).toBe(`${TAG}-1 01A123BC invoys.xlsx`);
  });

  it('no plate, or a truck named by its plate, says the name once', async () => {
    expect(await batchFileName(batchIds[1]!, 'invoys', 'xlsx')).toBe(`${TAG}-2 invoys.xlsx`);
    expect(await batchFileName(batchIds[2]!, 'invoys', 'xlsx')).toBe(`${TAG}-3 invoys.xlsx`);
  });

  it('a plan with no truck yet keeps its own word', async () => {
    expect(await batchFileName(null, 'reja v2', 'xlsx')).toBe('reja v2.xlsx');
  });

  it('an act carries the client’s code and the warehouse’s own day', async () => {
    expect(await handoverActFileName(handoverId)).toBe(`${TAG} akt 06.03.2026.pdf`);
  });
});
