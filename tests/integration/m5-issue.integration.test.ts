import 'dotenv/config';
import { and, asc, eq } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  attachments,
  batches,
  boxes,
  clients,
  events,
  handovers,
  users,
  warehouses,
  clientNotices,
} from '@/modules/platform/db/schema';
import { confirmReceipt } from '@/modules/wms/receipts/service';
import { recordVerdict, submitPlan } from '@/modules/wms/planning/service';
import { departBatch, ingestLoadScans } from '@/modules/wms/scanning/service';
import { ingestUnloadScans } from '@/modules/wms/scanning/unload';
import { emitArrivalStaffEvent } from '@/modules/wms/notices/arrival-staff';
import { issueCargo, type IssueCargoInput } from '@/modules/wms/issue/service';
import { buildHandoverAct } from '@/modules/wms/documents/handover-act';
import { nextBatchCode } from '@/modules/wms/codes';
import { PDFDocument } from 'pdf-lib';
import { cargoOf, issueBoxes } from '../fixtures/issue';

/** M5: ready_for_pickup at customs unload, issue-to-client, quick batch. */

const WH_O = 'M5STO';
const WH_C = 'M5STC'; // customs type
let originId: string;
let customsId: string;
let actorId: string;
let clientId: string;
const ctx = () => ({ actorId });

async function makeLot(boxCount: number) {
  const receiptId = uuidv4();
  const lotId = uuidv4();
  await db.insert(attachments).values({
    entityType: 'receipt_lot',
    entityId: lotId,
    kind: 'photo',
    storageKey: `m5test/${lotId}`,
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
          productNameZh: '出口货',
          boxCount,
          dimsMode: 'uniform',
          boxLengthCm: 30,
          boxWidthCm: 30,
          boxHeightCm: 30,
          boxWeightKg: 5,
        },
      ],
      extraCosts: [],
    },
    ctx(),
  );
  const rows = await db.select().from(boxes).where(eq(boxes.lotId, lotId)).orderBy(asc(boxes.seqInLot));
  return { lotId, boxIds: rows.map((b) => b.id), shortCodes: rows.map((b) => b.shortCode) };
}

function scan(batchId: string, code: string, extra: Record<string, unknown> = {}) {
  return {
    clientEventUuid: uuidv4(),
    batchId,
    code,
    method: 'qr' as const,
    scannedAt: new Date().toISOString(),
    ...extra,
  };
}

beforeAll(async () => {
  async function ensureWarehouse(code: string, type: string): Promise<string> {
    const existing = await db.query.warehouses.findFirst({ where: eq(warehouses.code, code) });
    if (existing) return existing.id;
    const [wh] = await db
      .insert(warehouses)
      .values({ code, name: `M5 ${code}`, country: 'UZ', type, timezone: 'Asia/Tashkent', batchPrefix: code })
      .returning();
    return wh!.id;
  }
  originId = await ensureWarehouse(WH_O, 'origin');
  customsId = await ensureWarehouse(WH_C, 'customs');
  actorId = (await db.select().from(users).limit(1))[0]!.id;
  const suffix = String(Date.now()).slice(-6);
  const [c] = await db.insert(clients).values({ clientCode: `M5${suffix}`, name: 'M5 client' }).returning();
  clientId = c!.id;
});

afterAll(async () => {
  await pgClient.end();
});

describe('UZ side', () => {
  it('customs unload → ready_for_pickup + ReadyForPickup event; partial issue → issued + handover', async () => {
    const lot = await makeLot(2);
    const sub = await submitPlan(
      { originWarehouseId: originId, destWarehouseId: customsId, lines: [{ lotId: lot.lotId, boxCount: 2 }] },
      ctx(),
    );
    const { batch } = await recordVerdict({ versionId: sub.version.id, verdict: 'approved' }, ctx());
    expect(batch!.type).toBe('export');
    for (const code of lot.shortCodes) {
      await ingestLoadScans([{ ...scan(batch!.id, code), addedOnSpot: false }], ctx());
    }
    await departBatch(batch!.id, ctx());
    for (const code of lot.shortCodes) {
      const [ack] = await ingestUnloadScans([scan(batch!.id, code)], ctx());
      expect(ack!.result).toBe('ok');
    }
    const landed = await db.select().from(boxes).where(eq(boxes.lotId, lot.lotId));
    expect(landed.every((b) => b.status === 'ready_for_pickup')).toBe(true);

    /*
     * The seller learns cargo arrived — ONCE per truck now, not once per
     * carton (owner, 2026-08-25). The event moved off the scan and onto the
     * arrival notice's own claim, so the assertion follows it: scanning emits
     * nothing, and the sweep's own function emits exactly one.
     */
    expect(
      await db
        .select()
        .from(events)
        .where(and(eq(events.type, 'ReadyForPickup'), eq(events.entityId, batch!.id))),
    ).toHaveLength(0);
    // ITS OWN notice, by batch: `staffPendingNotices` is global and this suite
    // shares one database, so «the first pending row» is another file's
    // fixture as often as not (#380).
    const [notice] = await db
      .select({ id: clientNotices.id })
      .from(clientNotices)
      .where(eq(clientNotices.refId, batch!.id));
    expect(notice).toBeTruthy();
    await emitArrivalStaffEvent(notice!.id);
    const readyEvents = await db
      .select()
      .from(events)
      .where(and(eq(events.type, 'ReadyForPickup'), eq(events.entityId, batch!.id)));
    expect(readyEvents).toHaveLength(1);

    // Partial issue: 1 of 2, COUNTED — nobody named a carton. The cargo came
    // off one of our trucks and carries no price, which used to refuse the
    // press; since 2026-12-22 (docs/YUK-BERISH.md, his 1b/2b) nothing does.
    const press: IssueCargoInput = {
      pressId: uuidv4(),
      warehouseId: customsId,
      party: [clientId],
      personName: 'Oluvchi Aka',
      personPhone: '+998901112233',
      groups: [
        {
          clientId,
          lines: [{ lotId: lot.lotId, truckId: batch!.id, crateId: null, n: 1, seen: 2, boxIds: [] }],
        },
      ],
    };
    const first = await issueCargo(press, ctx());
    expect(first).toMatchObject({ boxes: 1, replay: false });
    const handoverId = first.groups[0]!.handoverId;

    // Idempotent by the PRESS. The number is a count, so a second sending that
    // was not recognised would hand out the OTHER carton — which is why this
    // press names none: a named one could not be handed twice anyway.
    const again = await issueCargo(press, ctx());
    expect(again).toMatchObject({ boxes: 1, replay: true });
    expect(again.groups[0]!.handoverId).toBe(handoverId);

    const after = await db.select().from(boxes).where(eq(boxes.lotId, lot.lotId));
    // A bare count takes the lowest number first.
    expect(after.find((b) => b.id === lot.boxIds[0])!.status).toBe('issued');
    expect(after.find((b) => b.id === lot.boxIds[1])!.status).toBe('ready_for_pickup');
    const saved = await db.query.handovers.findFirst({ where: eq(handovers.id, handoverId) });
    expect(saved?.kind).toBe('issued_to_client');
    expect(saved?.clientId).toBe(clientId);
    // No tick is written by anybody any more; what was owed still is.
    expect(saved?.debtOk).toBe(false);
    expect(saved?.priceOk).toBe(false);
    expect(saved?.owedUsd).toBe('0.00');

    // Round 100, item 6: the event carries WHAT was handed — the client's
    // Telegram message is built from this payload, and a bare box count was
    // the owner's complaint. One of two 5 kg / 0.027 m³ boxes = half the lot.
    const [issuedEvent] = await db
      .select()
      .from(events)
      .where(and(eq(events.type, 'BoxIssued'), eq(events.entityId, handoverId)));
    const payload = issuedEvent!.payload as {
      lots: { letter: string | null; productNameZh: string; boxCount: number; totalWeightKg: number; totalVolumeM3: number }[];
      weightKg: number;
      volumeM3: number;
    };
    expect(payload.lots).toHaveLength(1);
    expect(payload.lots[0]!.productNameZh).toBe('出口货');
    expect(payload.lots[0]!.boxCount).toBe(1);
    expect(payload.lots[0]!.totalWeightKg).toBeCloseTo(5, 3);
    expect(payload.lots[0]!.totalVolumeM3).toBeCloseTo(0.027, 3);
    expect(payload.weightKg).toBeCloseTo(5, 3);
  });

  /**
   * The act was drawn on exactly one A4 page: every row past ~33 was silently
   * discarded, and both sides signed an incomplete list. 50 rows × 17pt
   * physically exceed one page's row space, so a correct renderer MUST emit a
   * second page — page count is the decisive observable (pdf-lib cannot
   * extract text back).
   */
  it('the handover act paginates instead of truncating at one page', async () => {
    const lot = await makeLot(50);
    const handover = await issueBoxes(
      { clientId, warehouseId: originId, boxIds: lot.boxIds, personName: 'Katta Oluvchi' },
      ctx(),
    );

    const pdf = await buildHandoverAct(handover.id);
    const parsed = await PDFDocument.load(pdf!);
    expect(parsed.getPageCount()).toBeGreaterThanOrEqual(2);
  }, 30_000);

  /**
   * The other half of the same paper: the same fifty cartons COUNTED out are
   * one line «× 50», because fifty codes nobody read are fifty claims a
   * customer would be signing (docs/YUK-BERISH.md §7).
   */
  it('the act of a COUNTED handover is one line, not fifty codes', async () => {
    const lot = await makeLot(50);
    const named = await cargoOf({ clientId, warehouseId: originId, boxIds: lot.boxIds });
    const counted: IssueCargoInput = {
      ...named,
      groups: named.groups.map((group) => ({
        ...group,
        lines: group.lines.map((line) => ({ ...line, boxIds: [] })),
      })),
    };
    const { groups } = await issueCargo(counted, ctx());
    expect(groups[0]!.boxes).toBe(50);
    const parsed = await PDFDocument.load((await buildHandoverAct(groups[0]!.handoverId))!);
    expect(parsed.getPageCount()).toBe(1);
  }, 30_000);

  it('quick batch loads loose boxes without the not-on-plan ceremony', async () => {
    const lot = await makeLot(1);
    const origin = (await db.query.warehouses.findFirst({ where: eq(warehouses.id, originId) }))!;
    const batch = await db.transaction(async (tx) => {
      const code = await nextBatchCode(tx, origin);
      const [row] = await tx
        .insert(batches)
        .values({
          code,
          originWarehouseId: originId,
          destWarehouseId: customsId,
          type: 'distribution',
          status: 'forming',
          createdBy: actorId,
        })
        .returning();
      return row!;
    });
    const [ack] = await ingestLoadScans(
      [{ ...scan(batch.id, lot.shortCodes[0]!), addedOnSpot: false }],
      ctx(),
    );
    expect(ack!.result).toBe('ok');
    const row = (await db.select().from(boxes).where(eq(boxes.id, lot.boxIds[0]!)))[0]!;
    expect(row.status).toBe('loading');
    expect(row.flags).toEqual([]);
  });
});
