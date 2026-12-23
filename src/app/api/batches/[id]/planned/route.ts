import { and, asc, eq, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import {
  batches,
  boxes,
  clients,
  crates,
  loadPlans,
  receiptLots,
  receipts,
  warehouses,
} from '@/modules/platform/db/schema';
import { AuthError, authorize, getActor } from '@/modules/platform/rbac/authorize';
import { json } from '@/modules/platform/http/json';
import { reroutedAwayFor } from '@/modules/wms/batches/reroute';
import { batchMemberFilter } from '@/modules/wms/scanning/unload';
import { countOnlyLotsOnTruck } from '@/modules/wms/scanning/count-rules';
import { countedOutSql } from '@/modules/wms/issue/counted-out';
import { codeIdentity } from '@/modules/wms/labels/code-identity';
import { factoryAwaitedByTruck, planFactoryReady } from '@/modules/wms/planning/factory';
import { awaitedLines } from '@/modules/wms/planning/factory-view';
import { planRoadReady, roadOwedForTruck } from '@/modules/wms/planning/road';
import { taxRefundReady } from '@/modules/wms/receipts/taxrefund-ready';
import { taxRefundSql } from '@/modules/wms/receipts/tax-refund-sql';
import { lotZhLabelSql } from '@/modules/wms/receipts/lot-name';

/** Siblings shipped for count-only lots, over the whole snapshot (said when it bites). */
const COUNT_ONLY_SIBLING_CAP = 2000;

/**
 * Loading-mode snapshot: planned/loaded boxes of the batch + active crate
 * codes at the origin WH. The phone caches this for offline local validation
 * (<300 ms feedback without a round-trip).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const batch = await db.query.batches.findFirst({ where: eq(batches.id, id) });
  if (!batch) return Response.json({ error: 'not_found' }, { status: 404 });
  try {
    // Loader at the origin OR unloader at the destination.
    await authorize('scan.load', { warehouseId: batch.originWarehouseId }).catch(() =>
      authorize('scan.unload', { warehouseId: batch.destWarehouseId }),
    );
  } catch (err) {
    if (err instanceof AuthError) {
      // An unloader the truck was taken from (the reroute round): 409 and
      // where it goes now, so the screen drops its cached snapshot and says
      // «endi {to} ga boradi» — a 403 read «not your warehouse OR session
      // expired, sign in again», a re-login loop for a person whose session
      // is fine.
      const actor = await getActor();
      const away = actor ? await reroutedAwayFor(actor, 'scan.unload', batch) : null;
      if (away) return Response.json({ error: 'batch_rerouted', to: away.toCode }, { status: 409 });
      return Response.json({ error: 'forbidden' }, { status: 403 });
    }
    throw err;
  }

  // Includes boxes already accepted here — see batchMemberFilter.
  const memberFilter = batchMemberFilter(id);

  const memberBoxes = await db
    .select({
      shortCode: boxes.shortCode,
      status: boxes.status,
      letter: receiptLots.letter,
      lotId: receiptLots.id,
      productNameZh: sql<string>`${lotZhLabelSql(sql`${receiptLots}`)}`,
      clientCode: clients.clientCode,
      marking: receipts.unclaimedMarking,
      // The loading list groups crated boxes under their crate so the
      // operator scans the crate instead of hunting loose boxes (owner).
      crateCode: crates.code,
      // Per-box weight and volume so the loading screen can total what is
      // actually on the truck (owner: "yuklash paytida umumiy kubi, kilosi
      // va kg/m³ ko'rinsa"). A lot's boxes are identical by construction —
      // nothing in this business weighs a box on its own.
      perBoxKg: sql<string>`${receiptLots.totalWeightKg} / ${receiptLots.boxCount}`,
      perBoxM3: sql<string>`${receiptLots.totalVolumeM3} / ${receiptLots.boxCount}`,
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    .leftJoin(crates, eq(boxes.crateId, crates.id))
    .where(memberFilter)
    .orderBy(asc(receiptLots.letter), asc(boxes.seqInLot));

  // Crate codes for local crate-scan expansion offline: crates at the origin
  // WH (load mode) plus crates any member box belongs to (unload mode).
  const memberCrateIds = [
    ...new Set(
      (
        await db
          .select({ crateId: boxes.crateId })
          .from(boxes)
          .where(memberFilter)
      )
        .map((r) => r.crateId)
        .filter(Boolean) as string[],
    ),
  ];
  // ACTIVE crates only, and the array goes through `inArray` rather than a
  // raw `IN ${…}` fragment (a JS array bound into raw sql is not a postgres
  // array — the recorded footgun). Both were bytes nobody could scan: a
  // dissolved crate has had its members' `crate_id` cleared since round 31,
  // so it can never expand to anything, and it stayed on this list for ever
  // — one warehouse had 612 crates and 1,632 box codes riding a five-box
  // batch's snapshot, 56 KB re-sent every 15 seconds (round 110).
  const originCrates = await db
    .select({ id: crates.id, code: crates.code })
    .from(crates)
    .where(
      and(
        eq(crates.status, 'active'),
        memberCrateIds.length
          ? or(eq(crates.warehouseId, batch.originWarehouseId), inArray(crates.id, memberCrateIds))
          : eq(crates.warehouseId, batch.originWarehouseId),
      ),
    );
  const crateBoxes = originCrates.length
    ? await db
        .select({ crateId: boxes.crateId, shortCode: boxes.shortCode })
        .from(boxes)
        .where(inArray(boxes.crateId, originCrates.map((c) => c.id)))
    : [];
  const byCrate = new Map<string, string[]>();
  for (const row of crateBoxes) {
    if (!row.crateId) continue;
    byCrate.set(row.crateId, [...(byCrate.get(row.crateId) ?? []), row.shortCode]);
  }

  // Quick batches have no plan, so the manual "sticker lost" sheet has no
  // list to tap. Ship the origin warehouse's loadable stock instead (owner's
  // request: pick the box, don't type the code). The quick flag itself must
  // come from "has no plan" — NOT from "has no member boxes", because the
  // first loaded box becomes a member and would flip the screen mid-work.
  const hasPlan = !!(await db.query.loadPlans.findFirst({
    where: eq(loadPlans.batchId, id),
  }));
  let available: typeof memberBoxes = [];
  if (['forming', 'loading'].includes(batch.status)) {
    if (!hasPlan) {
      available = await db
        .select({
          shortCode: boxes.shortCode,
          status: boxes.status,
          letter: receiptLots.letter,
          lotId: receiptLots.id,
          productNameZh: sql<string>`${lotZhLabelSql(sql`${receiptLots}`)}`,
          clientCode: clients.clientCode,
          marking: receipts.unclaimedMarking,
          crateCode: crates.code,
          perBoxKg: sql<string>`${receiptLots.totalWeightKg} / ${receiptLots.boxCount}`,
          perBoxM3: sql<string>`${receiptLots.totalVolumeM3} / ${receiptLots.boxCount}`,
        })
        .from(boxes)
        .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
        .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
        .leftJoin(clients, eq(receipts.clientId, clients.id))
        .leftJoin(crates, eq(boxes.crateId, crates.id))
        .where(
          sql`${boxes.currentWarehouseId} = ${batch.originWarehouseId} AND ${boxes.status} IN ('in_stock', 'ready_for_pickup')`,
        )
        .orderBy(asc(receiptLots.letter), asc(boxes.seqInLot))
        .limit(1500);
    }
  }

  // Count-only lots (0112, Q4/Q8): lots the office counts on this truck — so
  // the phone refuses a scan of one in words, at once and offline, before
  // the server says the same. The side follows the truck: loading until it
  // leaves, unloading after. `siblings` are the lots' cartons the snapshot
  // does NOT already carry (an origin sibling of a lot counted aboard), so
  // the phone can recognise them too; bounded, and the bound is said.
  const side = ['forming', 'loading'].includes(batch.status) ? 'load' : 'unload';
  const modes = await countOnlyLotsOnTruck(db, {
    batchId: id,
    side,
    countedSide: side === 'load' ? 'load' : 'any',
    quickOriginId: side === 'load' && !hasPlan ? batch.originWarehouseId : null,
  });
  const inSnapshot = new Set([...memberBoxes, ...available].map((b) => b.shortCode));
  const lotIds = [...modes.keys()];
  const lotRows = lotIds.length
    ? await db
        .select({
          id: receiptLots.id,
          letter: receiptLots.letter,
          marking: receipts.unclaimedMarking,
          clientCode: clients.clientCode,
        })
        .from(receiptLots)
        .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
        .leftJoin(clients, eq(receipts.clientId, clients.id))
        .where(inArray(receiptLots.id, lotIds))
    : [];
  const siblingRows = lotIds.length
    ? await db
        .select({ lotId: boxes.lotId, shortCode: boxes.shortCode })
        .from(boxes)
        .where(
          and(
            inArray(boxes.lotId, lotIds),
            isNull(boxes.crateId),
            notInArray(boxes.status, ['void', 'issued', 'lost']),
            // Only where this truck's phones can meet them — aboard, or at
            // either end — never a lot's cartons in a third warehouse
            // (review access-2: codes the reader has no business with).
            or(
              eq(boxes.currentBatchId, id),
              inArray(boxes.currentWarehouseId, [batch.originWarehouseId, batch.destWarehouseId]),
            ),
          ),
        )
        .orderBy(asc(boxes.lotId), asc(boxes.seqInLot))
        .limit(COUNT_ONLY_SIBLING_CAP + inSnapshot.size + 1)
    : [];
  let siblingCount = 0;
  let countOnlyCapped = false;
  const siblingsByLot = new Map<string, string[]>();
  for (const r of siblingRows) {
    if (inSnapshot.has(r.shortCode)) continue;
    if (siblingCount >= COUNT_ONLY_SIBLING_CAP) {
      countOnlyCapped = true;
      break;
    }
    siblingCount += 1;
    siblingsByLot.set(r.lotId, [...(siblingsByLot.get(r.lotId) ?? []), r.shortCode]);
  }
  const countOnly = lotRows.map((l) => ({
    lotId: l.id,
    mode: modes.get(l.id)!,
    label: `${codeIdentity(l.marking, l.clientCode).main}-${l.letter ?? '?'}`,
    siblings: siblingsByLot.get(l.id) ?? [],
  }));

  // Compressed, and with an ETag: the phone re-reads this every 15 seconds
  // and Next does not compress a Route Handler's own response (round 110 —
  // measured 28,506 bytes on the wire against 975 gzipped).
  // The destination this snapshot was drawn for (the reroute review): the
  // unload screen stamps it on every scan it queues, and the sync judges a
  // row by it — so a scan made at the old gate is never landed at the new one
  // by a person who may act at both, and the screen can see the change on its
  // tick for every viewer, not only for one whose snapshot answers 409.
  const [dest] = await db
    .select({ code: warehouses.code })
    .from(warehouses)
    .where(eq(warehouses.id, batch.destWarehouseId));
  // Yo'ldagi yuk (docs/YOLDAGI-YUK.md §9): what the plan still owes from the
  // road, printed above the list, and its lots' codes in two kinds — free here
  // (accepted up to what the lot owes) and still on an inbound truck (refused
  // at once with that truck's code) — so a road carton never opens the red
  // «not on plan» and is never accepted green only to be taken back.
  const road =
    side === 'load' && hasPlan
      ? await roadOwedForTruck(db, await planRoadReady(), id, batch.originWarehouseId)
      : { lots: [], shelf: [], inbound: [], capped: false };
  // Factory cargo the plan waits for (0156, docs/ZAVOD-PLANDA.md): it has no
  // cartons and no codes until it is received here, so it is words alone.
  const factoryOwed =
    side === 'load' && hasPlan
      ? awaitedLines((await factoryAwaitedByTruck(db, await planFactoryReady(), [id])).get(id) ?? [])
      : [];
  // «🧾 Tax refund» (0153, docs/TAX-REFUND-BITIMSIZ.md §J4): the lots of the
  // snapshot whose prixod is marked — ONE top-level list of lot ids, never a
  // field on every carton (round 110's bytes: this is re-read every 15 s).
  // Absent on a server one migration behind; the screen reads it `?? []`.
  const snapshotLotIds = [...new Set([...memberBoxes, ...available].map((b) => b.lotId))];
  const taxRefundLots =
    snapshotLotIds.length > 0 && (await taxRefundReady())
      ? (
          // Raw, on an alias: in a single-table select drizzle names the column
          // bare, and a bare `receipt_id` inside the sentence's subquery binds
          // to the subquery's own table — every lot would read «marked» (#128).
          (await db.execute(sql`
            SELECT tl.id::text AS id FROM receipt_lots tl
             WHERE tl.id IN (${sql.join(
               snapshotLotIds.map((lotId) => sql`${lotId}::uuid`),
               sql`, `,
             )})
               AND ${taxRefundSql(sql`tl.receipt_id`)}
          `)) as unknown as { id: string }[]
        ).map((row) => row.id)
      : null;
  // The plan's lots partly handed out by a COUNT: the books' pick of numbers,
  // so a carton named there may well be the one in the loader's hand.
  const plannedLots = [...new Set(memberBoxes.filter((b) => b.status === 'planned').map((b) => b.lotId))].filter(
    (lotId) => !modes.has(lotId),
  );
  const countedOut =
    side === 'load' && hasPlan && plannedLots.length > 0
      ? (
          (await db.execute(sql`
            SELECT co.short_code FROM boxes co
             WHERE co.lot_id IN (${sql.join(
               plannedLots.map((lotId) => sql`${lotId}::uuid`),
               sql`, `,
             )})
               AND co.current_warehouse_id = ${batch.originWarehouseId}::uuid AND ${countedOutSql('co')}
             ORDER BY co.lot_id, co.seq_in_lot
             LIMIT ${COUNT_ONLY_SIBLING_CAP}
          `)) as unknown as { short_code: string }[]
        ).map((row) => row.short_code)
      : [];
  return json(request, {
    batch: {
      id: batch.id,
      code: batch.code,
      status: batch.status,
      destWarehouseId: batch.destWarehouseId,
      destCode: dest?.code ?? null,
    },
    quick: !hasPlan,
    boxes: memberBoxes,
    available,
    crates: originCrates.map((c) => ({ code: c.code, boxShortCodes: byCrate.get(c.id) ?? [] })),
    countOnly,
    countOnlyCapped,
    roadOwed: road.lots,
    roadShelf: road.shelf,
    roadInbound: road.inbound,
    ...(factoryOwed.length ? { factoryOwed } : {}),
    countedOut,
    ...(taxRefundLots ? { taxRefundLots } : {}),
  });
}
