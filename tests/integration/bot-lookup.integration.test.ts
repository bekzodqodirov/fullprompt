import 'dotenv/config';
import { eq, sql } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROLE_MATRIX } from '@/modules/platform/rbac/catalog';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  attachments,
  batches,
  boxes,
  clients,
  tgMessages,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { confirmReceipt } from '@/modules/wms/receipts/service';
import { recordVerdict, submitPlan } from '@/modules/wms/planning/service';
import { departBatch, ingestLoadScans } from '@/modules/wms/scanning/service';
import { botLookup, botLookupAnswer, type BotActor } from '@/modules/wms/bot/lookup';
import { plateFoldSql } from '@/modules/wms/batches/former-codes';
import { foldPlate } from '@/modules/platform/text/truck-name';
import { placeCargo } from '@/modules/wms/tracking/place-cargo';
import { unansweredChats, unansweredText } from '@/modules/wms/crm/unanswered';

/**
 * "Where is it?" and "who is waiting?" — the two questions batch B answers
 * in the bot. What matters in both is that the bot reads exactly as far as
 * the person's own grants and warehouses do: a bot that is wider than the
 * screens is a back door with a keyboard.
 */

const WH_O = 'BLKO';
const WH_D = 'BLKD';
let originId: string;
let destId: string;
let actorId: string;
let clientId: string;
let clientCode: string;
const ctx = () => ({ actorId });
/**
 * A number of this run's own. It was the fixed `+998901112233`, which
 * `telegram-live` also gives its client — on one database (CI's) the chat
 * then resolved to whichever carried it first in the book, so that file went
 * red or green by run order.
 */
const PHONE = `+99890${String(Date.now()).slice(-7)}`;

/** The unscoped reader (a logist): sees everything, money included. */
const boss = (): BotActor => ({
  id: actorId,
  permissions: new Set(['finance.view', 'plans.manage']),
  warehouseScoped: false,
  warehouseIds: [],
});

/** A warehouse hand at the DESTINATION, with no money grant. */
const destHand = (): BotActor => ({
  id: actorId,
  permissions: new Set(['scan.unload']),
  warehouseScoped: true,
  warehouseIds: [destId],
});

async function makeLot(boxCount: number) {
  const receiptId = uuidv4();
  const lotId = uuidv4();
  await db.insert(attachments).values({
    entityType: 'receipt_lot',
    entityId: lotId,
    kind: 'photo',
    storageKey: `blk/${lotId}`,
    fileName: 'x.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 1,
    uploadedBy: actorId,
  });
  await confirmReceipt(
    {
      receiptId,
      warehouseId: originId,
      clientId,
      unclaimedMarking: '',
      lots: [
        {
          id: lotId,
          productNameZh: '手机壳',
          productNameRu: 'Chexol',
          boxCount,
          dimsMode: 'uniform',
          boxLengthCm: 40,
          boxWidthCm: 30,
          boxHeightCm: 20,
          boxWeightKg: 5,
        },
      ],
      extraCosts: [],
    },
    ctx(),
  );
  const rows = await db.select().from(boxes).where(eq(boxes.lotId, lotId));
  return { lotId, boxIds: rows.map((b) => b.id), shortCodes: rows.map((b) => b.shortCode) };
}

beforeAll(async () => {
  async function ensureWarehouse(code: string): Promise<string> {
    const existing = await db.query.warehouses.findFirst({ where: eq(warehouses.code, code) });
    if (existing) return existing.id;
    const [wh] = await db
      .insert(warehouses)
      .values({
        code,
        name: `Bot ${code}`,
        country: 'CN',
        type: 'origin',
        timezone: 'Asia/Shanghai',
        batchPrefix: code,
      })
      .returning();
    return wh!.id;
  }
  originId = await ensureWarehouse(WH_O);
  destId = await ensureWarehouse(WH_D);
  actorId = (await db.select().from(users).limit(1))[0]!.id;
  clientCode = `BL${String(Date.now()).slice(-6)}`;
  // The client is ASSIGNED to the asking actor: since the AI round brought
  // this lookup to round 91's money scope, `finance.view` alone shows a
  // balance only for one's own book (the unassigned case is pinned in
  // ai-assistant.integration.test.ts) — this file's question stays what it
  // was, «does the grant gate the line at all».
  const [c] = await db
    .insert(clients)
    .values({ clientCode, name: 'Bot lookup mijoz', salesManagerId: actorId })
    .returning();
  clientId = c!.id;
});

afterAll(async () => {
  await pgClient.end();
});

describe('the bot answers "where is it?"', () => {
  it('a box code says whose it is, what it is and where', async () => {
    const lot = await makeLot(2);
    const answer = await botLookup(boss(), lot.shortCodes[0]!.toLowerCase());
    expect(answer).toContain(lot.shortCodes[0]!);
    expect(answer).toContain(clientCode);
    // The Russian name is preferred over the Chinese one, like everywhere else.
    expect(answer).toContain('Chexol');
    expect(answer).toContain('omborda');
    expect(answer).toContain(WH_O);
  });

  it('a client code totals the cargo, and the balance line obeys the grant', async () => {
    await makeLot(3);
    const withMoney = await botLookup(boss(), clientCode);
    expect(withMoney).toContain(clientCode);
    expect(withMoney).toContain('Balans');

    const noMoney = await botLookup(
      { ...boss(), permissions: new Set(['scan.load']) },
      clientCode,
    );
    // Same cargo, no money line — the finance screens' own gate.
    expect(noMoney).toContain(clientCode);
    expect(noMoney).not.toContain('Balans');
  });

  it('the client answer is the FULL picture: goods, status split, kg/m³, Σ (phase 4, item 6)', async () => {
    await makeLot(4);
    const answer = await botLookup(boss(), clientCode);
    // Per-(lot, warehouse) rows: goods (ru preferred), the warehouse, the
    // count with its status split, and the lot-share weights.
    expect(answer).toContain('Chexol');
    expect(answer).toContain(WH_O);
    expect(answer).toContain('karobka');
    expect(answer).toContain('omborda');
    expect(answer).toContain('kg');
    expect(answer).toContain('m³');
    expect(answer).toContain('Jami:');
  });

  it('a scoped hand asking a client code is TOLD about cargo beyond their floor, never «yuk yo‘q»', async () => {
    await makeLot(2);
    const answer = await botLookup(destHand(), clientCode);
    // Everything stands at the ORIGIN: no rows for this person — but the
    // absence is NAMED, or a scoped operator reads «no cargo» about cargo
    // that exists (round 36's rule, kept honest at the new detail level).
    expect(answer).toContain(clientCode);
    // No cargo LINE renders (the last-receipt number legitimately carries the
    // origin code — a receipt number is not a location).
    expect(answer).not.toContain('omborda');
    expect(answer).toContain('karobka boshqa joylarda');
  });

  it('a warehouse-scoped hand is told when cargo is not on their floor', async () => {
    const lot = await makeLot(1);
    const answer = await botLookup(destHand(), lot.shortCodes[0]!);
    // The box sits at the ORIGIN and this person works the destination.
    expect(answer).toContain('omboringizda emas');
    expect(answer).not.toContain('omborda');
  });

  it('a batch code says where it is going and how much rode it', async () => {
    const lot = await makeLot(2);
    const sub = await submitPlan(
      {
        originWarehouseId: originId,
        destWarehouseId: destId,
        lines: [{ lotId: lot.lotId, boxCount: 2 }],
      },
      ctx(),
    );
    const { batch } = await recordVerdict({ versionId: sub.version.id, verdict: 'approved' }, ctx());
    for (const code of lot.shortCodes) {
      await ingestLoadScans(
        [
          {
            clientEventUuid: uuidv4(),
            batchId: batch!.id,
            code,
            method: 'qr' as const,
            addedOnSpot: false,
            scannedAt: new Date().toISOString(),
          },
        ],
        ctx(),
      );
    }
    await departBatch(batch!.id, ctx());

    const answer = await botLookup(boss(), batch!.code);
    expect(answer).toContain(batch!.code);
    expect(answer).toContain(`${WH_O} → ${WH_D}`);
    expect(answer).toContain('Yuklangan: 2');

    // And the box now names its truck.
    const boxAnswer = await botLookup(boss(), lot.shortCodes[0]!);
    expect(boxAnswer).toContain(batch!.code);
    expect(boxAnswer).toContain('yo‘lda');

    // Item 12: the CLIENT answer names the truck's road, and offers the map
    // to somebody the map's door admits — never to somebody it bounces.
    const rich = await botLookupAnswer(boss(), clientCode);
    expect(rich?.text).toContain(`🚚 ${batch!.code} (${WH_O} → ${WH_D}) yo‘lda: 2 karobka`);
    expect(rich?.mapClientCode).toBe(clientCode);
    // A hand the trucks door does not admit: the answer, no map.
    const noDoor = await botLookupAnswer(
      { ...boss(), permissions: new Set(['finance.view', 'crm.leads']) },
      clientCode,
    );
    expect(noDoor?.text).toContain(clientCode);
    expect(noDoor?.mapClientCode).toBeUndefined();
    // The real seller holds `batches.view` since 2026-11-18 (his 2a): the
    // map opens to him, so the button is offered.
    const seller = await botLookupAnswer({ ...boss(), permissions: new Set(ROLE_MATRIX.sales_manager) }, clientCode);
    expect(seller?.mapClientCode).toBe(clientCode);
    // A box or a truck answer carries no client map.
    expect((await botLookupAnswer(boss(), batch!.code))?.mapClientCode).toBeUndefined();
  });

  it('a plated truck: the box and transit lines name its plate, and the plate typed any way finds it (2026-12-10)', async () => {
    const lot = await makeLot(2);
    const sub = await submitPlan(
      { originWarehouseId: originId, destWarehouseId: destId, lines: [{ lotId: lot.lotId, boxCount: 2 }] },
      ctx(),
    );
    const { batch } = await recordVerdict({ versionId: sub.version.id, verdict: 'approved' }, ctx());
    await ingestLoadScans(
      lot.shortCodes.map((code) => ({
        clientEventUuid: uuidv4(),
        batchId: batch!.id,
        code,
        method: 'qr' as const,
        addedOnSpot: false,
        scannedAt: new Date().toISOString(),
      })),
      ctx(),
    );
    await departBatch(batch!.id, ctx());
    // This file's own truck; the digits are the run's, so another run's truck never answers.
    const digits = String(Date.now()).slice(-5);
    await db.update(batches).set({ vehiclePlate: `01 A ${digits} BC` }).where(eq(batches.id, batch!.id));

    expect(await botLookup(boss(), lot.shortCodes[0]!)).toContain(
      `Partiya: ${batch!.code} [01 A ${digits} BC] (yo‘lda)`,
    );
    expect((await botLookupAnswer(boss(), clientCode))?.text).toContain(
      `🚚 ${batch!.code} [01 A ${digits} BC] (${WH_O} → ${WH_D}) yo‘lda: 2 karobka`,
    );

    // Typed unspaced, lower case, and on a Russian keyboard (Cyrillic А В С).
    for (const typed of [`01a${digits}bc`, `01 А ${digits} ВС`]) {
      const found = await botLookup(boss(), typed);
      expect(found, typed).toContain(`🚚 ${batch!.code}\n`);
      expect(found, typed).toContain(`Mashina: 01 A ${digits} BC`);
    }
    // A hand whose warehouses the truck never touched: the typed plate and
    // «not yours» — never the truck's name.
    const stranger = await botLookup(
      { id: actorId, permissions: new Set(['scan.unload']), warehouseScoped: true, warehouseIds: [uuidv4()] },
      `01a${digits}bc`,
    );
    expect(stranger).toBe(`🚚 01a${digits}bc\nBu sizning omboringizda emas.`);
    // A hand of the truck's own origin finds it — the scope is asked in the
    // query, beside the plate, before the limit (the review's TG-1).
    const ownHand = await botLookup(
      { id: actorId, permissions: new Set(['scan.unload']), warehouseScoped: true, warehouseIds: [originId] },
      `01a${digits}bc`,
    );
    expect(ownHand).toContain(`🚚 ${batch!.code}\n`);
    // Another plate's digits find nothing.
    expect(await botLookup(boss(), `01a${digits}xx`)).toBeNull();
  });

  it('the SQL plate fold and the JS one agree — the look-alike table has one home (the review’s TG-4)', async () => {
    const samples = ['01 a 123-bc', '01А123ВС', '01а123вс', '新A·12345', '０１A１２３BC', 'КА 777 ЕН', 'x-y.z/1'];
    for (const plate of samples) {
      const [row] = await db.execute<{ f: string }>(sql`SELECT ${plateFoldSql(sql`${plate}::text`)} AS f`);
      expect(row!.f, plate).toBe(foldPlate(plate));
    }
  });

  it('a warehouse row wears 🏭, and the phone goes only to whoever may read it (2026-09-26)', async () => {
    await makeLot(1);
    await db.update(clients).set({ phones: [PHONE] }).where(eq(clients.id, clientId));
    // A hand whose floor and trucks hold none of this client's cargo gets
    // the code and no number — the answer's own Σ decides, nothing wider.
    const elsewhere = await botLookupAnswer(
      { id: actorId, permissions: new Set(['scan.unload']), warehouseScoped: true, warehouseIds: [uuidv4()] },
      clientCode,
    );
    expect(elsewhere?.text).toContain(clientCode);
    expect(elsewhere?.text).not.toContain(PHONE);
    expect(elsewhere?.phones).toBeUndefined();
    // The hand standing next to the carton does (the owner: «skladchilarga
    // ham kerak»), beside the name and as a chat button.
    const hand = await botLookupAnswer(
      { id: actorId, permissions: new Set(['scan.unload']), warehouseScoped: true, warehouseIds: [originId] },
      clientCode,
    );
    expect(hand?.text).toContain('· 🏭 ');
    expect(hand?.text).toContain(`👤 ${clientCode} · Bot lookup mijoz · 📞 ${PHONE}`);
    expect(hand?.phones).toEqual([PHONE]);
    // The client book's reader does whatever the cargo…
    const book = await botLookupAnswer(
      { ...boss(), permissions: new Set(['clients.manage', 'plans.manage']), warehouseScoped: true, warehouseIds: [uuidv4()] },
      clientCode,
    );
    expect(book?.phones).toEqual([PHONE]);
    // …and so does the client's own seller, for their own client only.
    const own = await botLookupAnswer(
      { ...boss(), permissions: new Set(['clients.view_own']), warehouseScoped: true, warehouseIds: [uuidv4()] },
      clientCode,
    );
    expect(own?.phones).toEqual([PHONE]);
  });

  it('the staff map’s popup lists the place’s cargo lot by lot, narrowed to one client', async () => {
    const lot = await makeLot(2);
    const all = await placeCargo({ warehouseId: originId });
    expect(all.total).toBeGreaterThanOrEqual(1);
    const mine = await placeCargo({ warehouseId: originId }, clientCode.toLowerCase());
    const row = mine.lots.find((l) => l.lotId === lot.lotId)!;
    expect(row).toMatchObject({ clientCode, goods: 'Chexol', boxes: 2, kg: 10, m3: 0.048 });
    // The photograph the prixod was confirmed with is the thumbnail.
    expect(row.photoId).not.toBeNull();
    expect(Number.isNaN(new Date(row.receivedAt).getTime())).toBe(false);
    // Another client's filter sees none of it.
    expect((await placeCargo({ warehouseId: originId }, 'NOBODY1')).lots).toEqual([]);
  });

  it('nonsense and too-short input answer nothing at all', async () => {
    expect(await botLookup(boss(), 'zz')).toBeNull();
    expect(await botLookup(boss(), 'ZZ99-999999')).toBeNull();
  });
});

describe('the waiting-customer reminder', () => {
  it('fires once, only for silence past the threshold, and never after a reply', async () => {
    const peer = BigInt(Date.now()) * 1000n + 5n;
    const long = new Date(Date.now() - 90 * 60_000);
    const [old] = await db
      .insert(tgMessages)
      .values({
        clientId,
        managerUserId: actorId,
        peerId: peer,
        tgMessageId: 1n,
        direction: 'in',
        body: 'Narx qancha?',
        sentAt: long,
      })
      .returning();

    const due = await unansweredChats(30);
    const mine = due.find((c) => c.clientId === clientId);
    expect(mine, 'a client waiting 90 minutes is due at a 30-minute threshold').toBeDefined();
    expect(mine!.managerUserId).toBe(actorId);
    expect(mine!.waitingMinutes).toBeGreaterThanOrEqual(89);
    expect(unansweredText(mine!, 'https://x')).toContain(clientCode);
    expect(unansweredText(mine!, 'https://x')).toContain('Narx qancha?');

    // Marked → the same silence is never reported twice.
    await db
      .update(tgMessages)
      .set({ remindedAt: new Date() })
      .where(eq(tgMessages.id, old!.id));
    expect((await unansweredChats(30)).some((c) => c.clientId === clientId)).toBe(false);

    // A newer OUTGOING message means the ball is ours no longer.
    await db.insert(tgMessages).values({
      clientId,
      managerUserId: actorId,
      peerId: peer,
      tgMessageId: 2n,
      direction: 'out',
      body: 'Hozir hisoblab beramiz',
      sentAt: new Date(Date.now() - 60 * 60_000),
    });
    await db
      .update(tgMessages)
      .set({ remindedAt: null })
      .where(eq(tgMessages.id, old!.id));
    expect((await unansweredChats(30)).some((c) => c.clientId === clientId)).toBe(false);

    // A threshold of 0 switches the whole thing off.
    expect(await unansweredChats(0)).toEqual([]);
  });
});
