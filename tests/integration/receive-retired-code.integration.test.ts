import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import { agentCodeOpens, attachments, clients, receipts, users, warehouses } from '@/modules/platform/db/schema';
import { searchClients } from '@/modules/platform/clients/search';
import { retireMachineClientTx } from '@/modules/platform/clients/service';
import { confirmReceipt } from '@/modules/wms/receipts/service';
import { globalSearch } from '@/modules/wms/search/service';

/**
 * A code the AI opened and a person took back (stage 5): the customer may already have given it to the supplier, so a
 * carton with that code painted on it can still reach the shelf. Nobody's picker offers the retired code, and the
 * number is never minted again — so the carton is received as unclaimed cargo under what is written on it, and
 * anyone who looks for the code finds the prixod.
 */

const S = String(Date.now()).slice(-7);
const CODE = `RT${S}`;
let whId = '';
let userId = '';
let clientId = '';

beforeAll(async () => {
  const [wh] = await db
    .insert(warehouses)
    .values({ code: `RT${S}`, batchPrefix: `RT${S}`, name: `Bekor kod ${S}`, country: 'CN', type: 'origin', timezone: 'Asia/Shanghai' })
    .returning({ id: warehouses.id });
  whId = wh!.id;
  const [user] = await db
    .insert(users)
    .values({ phone: `+99876${S}1`, fullName: `Bekor kod ${S}`, passwordHash: 'x' })
    .returning({ id: users.id });
  userId = user!.id;
  const [client] = await db
    .insert(clients)
    .values({ clientCode: CODE, name: `Bekor mijoz ${S}`, phones: [`+99876${S}2`] })
    .returning({ id: clients.id });
  clientId = client!.id;
  // The machine's own register: only a code IT opened can be closed this way.
  await db.insert(agentCodeOpens).values({ clientId, clientCode: CODE, openedBy: 'tap', proof: 'none' });
});

// Audited rows point at them: put away, never deleted.
afterAll(async () => {
  if (userId) await db.update(users).set({ active: false }).where(inArray(users.id, [userId]));
  if (whId) await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, [whId]));
  await pgClient.end();
});

describe('a carton marked with a code that was taken back', () => {
  it('is received under its marking and found by that code', async () => {
    expect((await searchClients(CODE)).map((c) => c.clientCode)).toEqual([CODE]);
    expect(await db.transaction((tx) => retireMachineClientTx(tx, clientId, 'sinov', { actorId: userId }))).toBe(true);
    expect(await searchClients(CODE)).toEqual([]);

    const receiptId = uuidv4();
    const lotId = uuidv4();
    await db.insert(attachments).values({
      entityType: 'receipt_lot',
      entityId: lotId,
      kind: 'photo',
      storageKey: `bekor/${lotId}`,
      fileName: 'x.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1,
      uploadedBy: userId,
    });
    await confirmReceipt(
      {
        receiptId,
        warehouseId: whId,
        clientId: null,
        dealId: null,
        unclaimedMarking: CODE,
        lots: [
          { id: lotId, productNameZh: '手套', boxCount: 2, dimsMode: 'uniform', boxLengthCm: 40, boxWidthCm: 30, boxHeightCm: 20, boxWeightKg: 5 },
        ],
        extraCosts: [],
      },
      { actorId: userId },
    );

    const [row] = await db.select({ marking: receipts.unclaimedMarking, client: receipts.clientId }).from(receipts).where(eq(receipts.id, receiptId));
    expect(row).toEqual({ marking: CODE, client: null });
    const hits = await globalSearch(
      { id: userId, permissions: new Set(['receipts.edit']), warehouseScoped: false, warehouseIds: [] },
      CODE,
    );
    expect(hits.some((h) => h.href.includes(receiptId))).toBe(true);
  });
});
