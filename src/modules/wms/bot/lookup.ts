import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import {
  batches,
  boxes,
  clients,
  crates,
  receiptLots,
  receipts,
  warehouses,
} from '../../platform/db/schema';
import { inScope, type ScopedActor } from '../../platform/rbac/scope';
import { seesAllMoney } from '../finance/scope';
import { seesAllClients } from '../../platform/clients/card-door';
import { clientBalanceUsd } from '../finance/service';
import { arrivalLabelsForPairs } from '../documents/arrivals';
import { clientCargoRows } from '../inventory/client-cargo-now';
import { lotRuShownSql } from '../receipts/lot-name';
import { roadLossInScope, roadLossTruck } from '../boxes/road-loss';
import { dayIn, OFFICE_TZ } from '@/modules/platform/time/tashkent';
import { alias } from 'drizzle-orm/pg-core';
import { mayReadBatches } from '../batches/read-door';
import { latestPositions } from '../tracking/devices';
import { truckFor } from '../tracking/truck';
import { loadBorderHours } from '../tracking/border-queue';
import { batchByFormerCode, batchByReleasedName, formerCodesFor, formerNames, plateFoldSql } from '../batches/former-codes';
import { foldPlate, truckName } from '../../platform/text/truck-name';

/**
 * "Where is it?" — answered in the bot (owner's item 2).
 *
 * The question the office answers by telephone all day: a client rings, a
 * driver rings, and the person holding the phone is not at a computer. One
 * typed code — a client code, a box short code, a crate or a batch — and the
 * bot says what the system knows.
 *
 * It reads exactly as far as the person's own grants and warehouses reach:
 * a warehouse-scoped operator asking about cargo standing in another country
 * gets the honest "not in your warehouse", and the balance line appears only
 * for people the finance screens are open to. A read that is easier through
 * the bot than through the app would be a back door, and this bot is used by
 * everyone.
 */

/** A held queue's given wait in days, as the bot writes it — «2–3», «2,5», «3». */
function botDays(days: [number, number]): string {
  const one = (d: number) => String(d).replace('.', ',');
  return days[0] === days[1] ? one(days[1]) : `${one(days[0])}–${one(days[1])}`;
}

export interface BotActor extends ScopedActor {
  id: string;
  permissions: Set<string>;
}

const STATUS_UZ: Record<string, string> = {
  in_stock: 'omborda',
  planned: 'planda',
  loading: 'yuklanmoqda',
  in_transit: 'yo‘lda',
  ready_for_pickup: 'olib ketishga tayyor',
  issued: 'berilgan',
  lost: 'yo‘qolgan',
  void: 'bekor qilingan',
};

const BATCH_STATUS_UZ: Record<string, string> = {
  forming: 'shakllanmoqda',
  loading: 'yuklanmoqda',
  in_transit: 'yo‘lda',
  arrived: 'yetib keldi',
  unloaded: 'tushirildi',
  closed: 'yopilgan',
  cancelled: 'bekor qilingan',
};

const money = (n: number) => `$${n.toFixed(2)}`;

/**
 * The answer and what may ride under it: a client-code answer offers the
 * site map narrowed to that client (item 12) — only to somebody the map's
 * own door admits, or the button would open a page that bounces them.
 */
export interface BotAnswer {
  text: string;
  mapClientCode?: string;
  /**
   * The client's phones, for a «💬» button that opens a Telegram chat with
   * the number (the owner, 2026-09-26: «klient ismi yonida telefon nomi
   * chiqsin … linkga ohshab chiqsin chatga otib ketgani»). Only for somebody
   * `maySeePhones` admits.
   */
  phones?: string[];
}

/**
 * The answer to one typed line. Null when nothing matched — the caller says
 * so once, rather than every branch inventing its own "not found".
 */
export async function botLookup(actor: BotActor, raw: string): Promise<string | null> {
  return (await botLookupAnswer(actor, raw))?.text ?? null;
}

export async function botLookupAnswer(actor: BotActor, raw: string): Promise<BotAnswer | null> {
  const query = raw.trim();
  if (query.length < 3 || query.length > 40) return null;
  const upper = query.toUpperCase();

  // A box short code is the most specific thing anyone types, and it is the
  // one a warehouse hand reads off a label — try it first.
  const box = await lookupBox(actor, upper);
  if (box) return { text: box };

  const crate = await lookupCrate(actor, upper);
  if (crate) return { text: crate };

  const batch = await lookupBatch(actor, upper);
  if (batch) return { text: batch };

  const client = await lookupClient(actor, upper);
  if (!client) {
    // A truck's PLATE (the owner, 2026-12-10: the yard knows a truck by its
    // number) — after the client book, so a plate can never shadow a live
    // client code, and before the names trucks USED to wear.
    const plated = await lookupPlate(actor, query);
    if (plated) return { text: plated };
    // LAST, after the client book: a name a truck USED to wear (renamed on
    // the road, the owner's 1a) must never shadow a live client code.
    const former = await lookupFormerBatch(actor, upper);
    if (former) return { text: former };
    // …and after it, a number a cancelled truck GAVE BACK and nobody wears
    // yet (docs/NARX-VA-RAQAM.md §3.2.5): «YW-010» used to answer «bekor
    // qilingan» and would otherwise answer nothing until it is minted again.
    const released = await lookupReleasedBatch(actor, upper);
    return released ? { text: released } : null;
  }
  return {
    text: client.text,
    ...(mayReadBatches(actor.permissions) ? { mapClientCode: client.code } : {}),
    ...(client.phones.length ? { phones: client.phones } : {}),
  };
}

/**
 * May this person read a client's phone? The client book's own answer — the
 * whole book for `clients.manage` or `crm.leads.view_all`, one's own clients
 * for a seller — plus the warehouse's (the owner, 2026-09-26: «skladchilarga
 * ham kerak»): whoever can see this client's cargo right now, on their floor
 * or on a truck to or from it, may ring the person the cargo belongs to.
 * `cargoInReach` is the answer's own visible Σ, so the phone follows exactly
 * the cargo the reply already shows — a client with nothing near the hand
 * stays a code without a number.
 */
function maySeePhones(
  actor: BotActor,
  salesManagerId: string | null,
  cargoInReach: boolean,
): boolean {
  if (cargoInReach) return true;
  if (seesAllClients(actor)) return true;
  return (
    (actor.permissions.has('clients.view_own') || actor.permissions.has('crm.leads')) &&
    salesManagerId === actor.id
  );
}

async function lookupBox(actor: BotActor, code: string): Promise<string | null> {
  const [row] = await db
    .select({
      box: boxes,
      letter: receiptLots.letter,
      productZh: receiptLots.productNameZh,
      // As the screens show it (lot-name.ts): the bot may know only what the
      // person already sees, and the row they see prints the tarkib's name.
      productRu: sql<string | null>`${lotRuShownSql(sql`${receiptLots}`)}`,
      receiptNumber: receipts.number,
      clientCode: clients.clientCode,
      clientName: clients.name,
      marking: receipts.unclaimedMarking,
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    .where(sql`upper(${boxes.shortCode}) = ${code}`)
    .limit(1);
  if (!row) return null;

  // A box in transit belongs to nobody's warehouse; its batch's two ends are
  // what a scoped person may legitimately be asking about — and for a carton
  // lost on the road, which has neither pointer, the truck it was lost from
  // (U38; the search and the box card read the same rule).
  const batch = row.box.currentBatchId
    ? await db.query.batches.findFirst({ where: eq(batches.id, row.box.currentBatchId) })
    : null;
  const reachable =
    inScope(actor, row.box.currentWarehouseId) ||
    (batch
      ? inScope(actor, batch.originWarehouseId) || inScope(actor, batch.destWarehouseId)
      : false) ||
    (row.box.status === 'lost' &&
      !row.box.currentWarehouseId &&
      roadLossInScope(actor, await roadLossTruck(row.box.id)));
  if (!reachable) return `📦 ${row.box.shortCode}\n${outOfScope()}`;

  const wh = row.box.currentWarehouseId
    ? await db.query.warehouses.findFirst({ where: eq(warehouses.id, row.box.currentWarehouseId) })
    : null;
  const product = row.productRu?.trim() || row.productZh;
  return (
    `📦 ${row.box.shortCode}\n` +
    `${row.clientCode ?? row.marking ?? '—'}${row.clientName ? ` (${row.clientName})` : ''}` +
    `${row.letter ? ` · ${row.letter}` : ''} · ${product}\n` +
    `Holati: ${STATUS_UZ[row.box.status] ?? row.box.status}` +
    (wh ? ` · ${wh.code}` : '') +
    (batch
      ? `\nPartiya: ${truckName(batch.code, batch.vehiclePlate)} (${BATCH_STATUS_UZ[batch.status] ?? batch.status})`
      : '') +
    (row.receiptNumber ? `\nPrixod: ${row.receiptNumber}` : '')
  );
}

async function lookupCrate(actor: BotActor, code: string): Promise<string | null> {
  if (!/^CR-/.test(code)) return null;
  const [row] = await db
    .select({ crate: crates, clientCode: clients.clientCode, whCode: warehouses.code })
    .from(crates)
    .innerJoin(clients, eq(crates.clientId, clients.id))
    .innerJoin(warehouses, eq(crates.warehouseId, warehouses.id))
    .where(sql`upper(${crates.code}) = ${code}`)
    .limit(1);
  if (!row) return null;
  if (!inScope(actor, row.crate.warehouseId)) return `📦 ${row.crate.code}\n${outOfScope()}`;

  const members = await db
    .select({ shortCode: boxes.shortCode, status: boxes.status })
    .from(boxes)
    .where(eq(boxes.crateId, row.crate.id));
  const byStatus = new Map<string, number>();
  for (const m of members) byStatus.set(m.status, (byStatus.get(m.status) ?? 0) + 1);
  return (
    `🧰 ${row.crate.code} · ${row.clientCode}\n` +
    `${row.crate.status === 'active' ? 'Yig‘ilgan' : 'Tarqatilgan'} · ${row.whCode}\n` +
    `Ichida: ${members.length} karobka` +
    (byStatus.size
      ? `\n${[...byStatus].map(([s, n]) => `${STATUS_UZ[s] ?? s}: ${n}`).join(' · ')}`
      : '')
  );
}

type BatchRow = { batch: typeof batches.$inferSelect; originCode: string };

async function batchRowWhere(where: SQL): Promise<BatchRow | null> {
  const [row] = await db
    .select({ batch: batches, originCode: warehouses.code })
    .from(batches)
    .innerJoin(warehouses, eq(batches.originWarehouseId, warehouses.id))
    .where(where)
    .limit(1);
  return row ?? null;
}

function batchInScope(actor: BotActor, row: BatchRow): boolean {
  return inScope(actor, row.batch.originWarehouseId) || inScope(actor, row.batch.destWarehouseId);
}

async function lookupBatch(actor: BotActor, code: string): Promise<string | null> {
  const row = await batchRowWhere(sql`upper(${batches.code}) = ${code}`);
  if (!row) return null;
  if (!batchInScope(actor, row)) return `🚚 ${row.batch.code}\n${outOfScope()}`;
  return batchAnswer(row);
}

/**
 * A name the truck used to wear. Out of scope it answers exactly what the
 * current name would — the typed name and «not yours» — and NEVER the new
 * name, which would hand a stranger to a truck the old papers named.
 */
async function lookupFormerBatch(actor: BotActor, code: string): Promise<string | null> {
  const hit = await batchByFormerCode(code);
  if (!hit) return null;
  const row = await batchRowWhere(eq(batches.id, hit.batchId));
  if (!row) return null;
  if (!batchInScope(actor, row)) return `🚚 ${code}\n${outOfScope()}`;
  return (
    `↩️ ${hit.formerCode} — bu partiyaning oldingi nomi. Hozirgi nomi: ${row.batch.code}\n` +
    (await batchAnswer(row))
  );
}

/**
 * A number a cancelled truck gave back: «YW-010» finds «YW-010 (bekor)» while
 * no truck wears the number. Out of scope it answers the typed name and
 * «not yours», like the former name.
 */
async function lookupReleasedBatch(actor: BotActor, code: string): Promise<string | null> {
  const hit = await batchByReleasedName(code);
  if (!hit) return null;
  const row = await batchRowWhere(eq(batches.id, hit.batchId));
  if (!row) return null;
  if (!batchInScope(actor, row)) return `🚚 ${code}\n${outOfScope()}`;
  return `↩️ ${code} — bekor qilingan, raqami qaytarildi. Hozirgi nomi: ${row.batch.code}\n` + (await batchAnswer(row));
}

/** How many trucks one typed plate answers — a truck hired again and again wears the same plate on many trips. */
const PLATE_TRUCKS = 3;

/**
 * A typed PLATE (the owner, 2026-12-10): «01 A 123 BC» finds the truck stored
 * as «01A123BC» — both sides through `foldPlate`, so spaces, dashes, case and
 * a Russian keyboard's look-alike letters meet. The trucks still on the road
 * or being loaded come first, then the finished ones, newest first in each,
 * at most `PLATE_TRUCKS`.
 *
 * The stored plate is folded in SQL by ⌘K's own expression (`plateFoldSql`,
 * built from `foldPlate`'s table) and compared with the typed one EQUAL, so
 * «the same plate» has one definition on both doors; the scope and the
 * count are asked in the same statement, before the limit.
 *
 * Scoped like a truck code: only trucks whose two ends the person works. One
 * they may not open answers the TYPED plate and «not yours» — never its code,
 * which would hand a stranger the name of a truck their warehouse never saw.
 */
async function lookupPlate(actor: BotActor, typed: string): Promise<string | null> {
  const folded = foldPlate(typed);
  const digits = typed.normalize('NFKC').replace(/[^0-9]/g, '');
  // A plate carries a number and a letter; anything else here is a word.
  if (folded.length < 4 || digits.length < 2 || digits === folded) return null;
  // The WHOLE fold and the scope are asked in SQL, before any limit (the
  // review's TG-1): capped first and filtered after, a plate hired fifty
  // times on another warehouse's road said «not yours» to the person whose
  // older trips with it the cap had dropped, and «+N» counted fifty at most.
  const same = sql`${plateFoldSql(sql`${batches.vehiclePlate}`)} = ${folded}`;
  const scope = actor.warehouseScoped
    ? actor.warehouseIds.length > 0
      ? sql`(${inArray(batches.originWarehouseId, actor.warehouseIds)} OR ${inArray(batches.destWarehouseId, actor.warehouseIds)})`
      : sql`false`
    : sql`true`;
  const [rows, [counted]] = await Promise.all([
    db
      .select({ batch: batches, originCode: warehouses.code })
      .from(batches)
      .innerJoin(warehouses, eq(batches.originWarehouseId, warehouses.id))
      .where(and(same, scope))
      .orderBy(sql`${batches.status} IN ('closed', 'cancelled')`, desc(batches.createdAt))
      .limit(PLATE_TRUCKS),
    db
      .select({ mine: sql<number>`count(*) FILTER (WHERE ${scope})::int`, all: sql<number>`count(*)::int` })
      .from(batches)
      .where(same),
  ]);
  if (Number(counted?.all ?? 0) === 0) return null;
  if (rows.length === 0) return `🚚 ${typed}\n${outOfScope()}`;
  const mine = Number(counted?.mine ?? rows.length);
  const answers = await Promise.all(rows.map((row) => batchAnswer(row)));
  return answers.join('\n\n') + (mine > PLATE_TRUCKS ? `\n\n… +${mine - PLATE_TRUCKS} reys shu raqam bilan` : '');
}

/** The in-scope answer about one truck, by whichever name it was asked. */
async function batchAnswer(row: BatchRow): Promise<string> {
  const dest = warehouses;
  const destWh = await db.query.warehouses.findFirst({
    where: eq(dest.id, row.batch.destWarehouseId),
  });

  // What really rode it — the movement log, never the live pointer, which
  // unloading clears box by box (#152 / the manifest's lesson).
  const [counts] = await db
    .select({
      departed: sql<number>`count(DISTINCT bm.box_id)`,
    })
    .from(sql`box_movements bm`)
    .where(
      sql`bm.ref_type = 'batch' AND bm.ref_id = ${row.batch.id} AND bm.cause = 'batch_departed'
        AND NOT EXISTS (SELECT 1 FROM boxes vb WHERE vb.id = bm.box_id AND vb.status = 'void')`,
    );
  const [waiting] = await db
    .select({ n: sql<number>`count(*)` })
    .from(boxes)
    .where(and(eq(boxes.currentBatchId, row.batch.id), eq(boxes.status, 'in_transit')));

  const former = formerNames(await formerCodesFor(row.batch.id), row.batch.code);
  return (
    `🚚 ${row.batch.code}\n` +
    (former.length ? `Oldingi nomi: ${former.join(' → ')}\n` : '') +
    `${row.originCode} → ${destWh?.code ?? '—'} · ${BATCH_STATUS_UZ[row.batch.status] ?? row.batch.status}\n` +
    `Yuklangan: ${Number(counts?.departed ?? 0)} karobka` +
    (Number(waiting?.n ?? 0) > 0 ? `\nHali qabul qilinmagan: ${Number(waiting!.n)}` : '') +
    (row.batch.departedAt
      ? `\nJo‘nadi: ${dayIn(row.batch.departedAt, OFFICE_TZ)}`
      : '') +
    (row.batch.vehiclePlate ? `\nMashina: ${row.batch.vehiclePlate}` : '') +
    (row.batch.driverName ? `\nHaydovchi: ${row.batch.driverName}` : '')
  );
}

async function lookupClient(
  actor: BotActor,
  code: string,
): Promise<{ text: string; code: string; phones: string[] } | null> {
  const [client] = await db
    .select()
    .from(clients)
    .where(sql`upper(${clients.clientCode}) = ${code}`)
    .limit(1);
  if (!client) return null;

  // The FULL cargo picture (phase 4, the owner's item 6): per (lot,
  // warehouse) — goods · boxes with the status split · kg · m³ · the truck
  // it arrived on — inside the same cut the stock screen makes. ONE grouped
  // query (the bot answers on grammy's sequential poller, round 101) — the
  // client card's «Yuklar» tab reads the same rows, so the bot and the card
  // cannot disagree about where a carton is — then #853's arrival rule for
  // the partiya, one query per warehouse the client actually stands in.
  const rows = await clientCargoRows([client.id]);

  // In-transit visibility: unscoped actors as always, PLUS the batch's two
  // ends for scoped ones — wms/search's own rule, a recorded widening.
  const transitBatchIds = [...new Set(rows.filter((r) => r.batchId).map((r) => r.batchId!))];
  const originWh = alias(warehouses, 'origin_wh');
  const destWh = alias(warehouses, 'dest_wh');
  const transitBatches = transitBatchIds.length
    ? await db
        .select({
          batch: batches,
          originCode: originWh.code,
          destCode: destWh.code,
          originCountry: originWh.country,
          destCountry: destWh.country,
        })
        .from(batches)
        .innerJoin(originWh, eq(batches.originWarehouseId, originWh.id))
        .innerJoin(destWh, eq(batches.destWarehouseId, destWh.id))
        .where(inArray(batches.id, transitBatchIds))
    : [];
  const batchById = new Map(transitBatches.map((b) => [b.batch.id, b.batch]));
  const endsById = new Map(transitBatches.map((b) => [b.batch.id, b]));

  const share = (total: string | null, lotBoxes: number, n: number, digits: number) => {
    const t = total === null ? null : Number(total);
    return t === null || !Number.isFinite(t) || lotBoxes <= 0
      ? null
      : (t * (n / lotBoxes)).toFixed(digits);
  };

  let hiddenBoxes = 0;
  // Standing cargo folds per (lot, warehouse); transit folds per batch.
  const standing = new Map<
    string,
    {
      lotId: string;
      warehouseId: string;
      whCode: string;
      product: string;
      lotBoxes: number;
      lotKg: string | null;
      lotM3: string | null;
      n: number;
      byStatus: Map<string, number>;
    }
  >();
  const transit = new Map<
    string,
    { batchId: string | null; code: string; plate: string | null; route: string; n: number; kg: number; m3: number }
  >();
  for (const r of rows) {
    const n = Number(r.n);
    if (r.status === 'in_transit') {
      const b = r.batchId ? batchById.get(r.batchId) : undefined;
      const reachable =
        !actor.warehouseScoped ||
        (b ? inScope(actor, b.originWarehouseId) || inScope(actor, b.destWarehouseId) : false);
      if (!reachable) {
        hiddenBoxes += n;
        continue;
      }
      const key = b?.id ?? 'yolda';
      const ends = b ? endsById.get(b.id) : undefined;
      const entry = transit.get(key) ?? {
        batchId: b?.id ?? null,
        code: b?.code ?? 'yo‘lda',
        plate: b?.vehiclePlate ?? null,
        route: ends ? `${ends.originCode} → ${ends.destCode}` : '',
        n: 0,
        kg: 0,
        m3: 0,
      };
      entry.n += n;
      entry.kg += Number(share(r.lotKg, r.lotBoxes, n, 1) ?? 0);
      entry.m3 += Number(share(r.lotM3, r.lotBoxes, n, 3) ?? 0);
      transit.set(key, entry);
      continue;
    }
    if (!inScope(actor, r.warehouseId)) {
      hiddenBoxes += n;
      continue;
    }
    if (!r.warehouseId || !r.whCode) continue;
    const key = `${r.lotId}|${r.warehouseId}`;
    const entry = standing.get(key) ?? {
      lotId: r.lotId,
      warehouseId: r.warehouseId,
      whCode: r.whCode,
      product: r.productRu?.trim() || r.productZh,
      lotBoxes: r.lotBoxes,
      lotKg: r.lotKg,
      lotM3: r.lotM3,
      n: 0,
      byStatus: new Map<string, number>(),
    };
    entry.n += n;
    entry.byStatus.set(r.status, (entry.byStatus.get(r.status) ?? 0) + n);
    standing.set(key, entry);
  }

  // The partiya each shelf-standing lot arrived on (#853's rule, verbatim) —
  // a batch's «KAS-012 [01A123BC]», or a factory trip's «ZR-00012 [01A123BC]
  // · factory» (`arrivalLabel` prints the plate, 2026-12-10).
  const arrivalLabels = await arrivalLabelsForPairs(
    [...standing.values()].map((s) => ({ lotId: s.lotId, warehouseId: s.warehouseId })),
  );

  const LINE_CAP = 20;
  const standingLines = [...standing.values()]
    .sort((a, b) => a.whCode.localeCompare(b.whCode) || a.product.localeCompare(b.product))
    .map((s) => {
      const kg = share(s.lotKg, s.lotBoxes, s.n, 1);
      const m3 = share(s.lotM3, s.lotBoxes, s.n, 3);
      const statuses = [...s.byStatus]
        .map(([st, c]) => `${STATUS_UZ[st] ?? st} ${c}`)
        .join(' · ');
      const labels = arrivalLabels.get(`${s.lotId}|${s.warehouseId}`) ?? [];
      return (
        `· 🏭 ${s.whCode}: ${s.product} — ${s.n} karobka (${statuses})` +
        (kg !== null ? ` · ${kg} kg` : '') +
        (m3 !== null ? ` · ${m3} m³` : '') +
        (labels.length ? ` · 🚚 ${labels.join(', ')}` : '')
      );
    });
  // Where each truck is and how long it still has — the map's own clock
  // (`truckFor`: the live phone fix when fresh, else the route's hours
  // anchored on the checkpoint pin), so the bot and the map never disagree.
  const fixes = transit.size
    ? await latestPositions(
        [...transit.values()].flatMap((tr) => {
          const ends = tr.batchId ? endsById.get(tr.batchId) : undefined;
          return ends
            ? [
                {
                  id: ends.batch.id,
                  originCode: ends.originCode,
                  destCode: ends.destCode,
                  departedAt: ends.batch.departedAt,
                  // An arrived truck's yard clock stops at its first unload scan.
                  until: ends.batch.status === 'arrived' ? ends.batch.arrivedAt : null,
                },
              ]
            : [];
        }),
      )
    : new Map();
  // The typed border queues, once for the answer (#432).
  const waits = transit.size ? await loadBorderHours() : {};
  const transitLines: string[] = [];
  for (const tr of transit.values()) {
    const ends = tr.batchId ? endsById.get(tr.batchId) : undefined;
    const marker = ends
      ? await truckFor(ends.batch, ends, waits, fixes.get(ends.batch.id)).catch(() => null)
      : null;
    // A live fix on a road the schedule does not know has no clock at all
    // (`remainingDays` [0, 0]) — say nothing rather than «late». Days only
    // where a date may be printed (`dated`: O15 — a truck pinned in
    // Uzbekistan has no date in the customer's cabinet, so none here).
    // At its gate by the phone: how long it has stood there, and past the
    // stuck days the unloading to check — never the driver (the board's words).
    const days = !marker
      ? ''
      : marker.atGate && marker.gateDays !== null
        ? (marker.gateDays === 0 ? ' · bugun keldi' : ` · ${marker.gateDays} kundan beri turibdi`) +
          (marker.gateStuck ? ' — ⏱ tushirishni tekshiring' : '')
        : marker.queue
          ? // Held at Horgos or Yallama (docs/XORGOS-NAVBAT.md, his 5a): the day
            // of the wait and the wait given; past it, no date — said so.
            ` · ⏱ ${marker.queue.post === 'khorgos' ? 'Horgos' : 'Yallama'} navbatida ${marker.queue.day}-kun` +
            (marker.queue.over
              ? ` — ${marker.queue.typed ? 'kiritilgan' : 'odatdagi'} ${botDays(marker.queue.givenDays)} kundan oshdi`
              : ` (${botDays(marker.queue.givenDays)} kundan)` +
                (marker.dated ? ` · ~${marker.remainingDays[0]}–${marker.remainingDays[1]} kun` : ''))
        : marker.overdue
          ? ' · ⏱ muddatdan oshdi'
          : marker.dated
          ? ` · ⏱ ~${marker.remainingDays[0]}–${marker.remainingDays[1]} kun`
          : '';
    transitLines.push(
      `· 🚚 ${truckName(tr.code, tr.plate)}${tr.route ? ` (${tr.route})` : ''} ${marker?.atGate ? 'manzilda, tushirilmagan' : 'yo‘lda'}: ${tr.n} karobka` +
        (tr.kg > 0 ? ` · ${tr.kg.toFixed(1)} kg` : '') +
        (tr.m3 > 0 ? ` · ${tr.m3.toFixed(3)} m³` : '') +
        days +
        (marker ? (marker.live ? ' · 📡 jonli' : ' · taxminiy') : ''),
    );
  }
  const allLines = [...standingLines, ...transitLines];
  const lines = allLines.slice(0, LINE_CAP);
  if (allLines.length > LINE_CAP) lines.push(`… +${allLines.length - LINE_CAP} qator`);
  // A scoped operator must never read «yuk yo‘q» about cargo that exists —
  // the dropped rows are counted and said (round 36's rule, kept honest).
  if (hiddenBoxes > 0) lines.push(`(+${hiddenBoxes} karobka boshqa joylarda — sizga ko‘rinmaydi)`);

  // Money is a permission, not a courtesy — and since round 91 it is also
  // OWNED: `finance.view` alone is a seller, and a seller reads only their
  // own book (`finance/scope.ts`). This line had kept the pre-91 two-grant
  // check, so the bot answered a balance the /finance screen refuses — found
  // by the AI round's review, because a conversational door makes a quiet
  // leak a loud one.
  const canSeeMoney =
    (actor.permissions.has('finance.view') || actor.permissions.has('finance.manage')) &&
    (seesAllMoney(actor) || client.salesManagerId === actor.id);
  const balance = canSeeMoney ? await clientBalanceUsd(client.id) : null;

  // Confirmed only: voidReceipt keeps confirmed_at, so an annulled prixod
  // would otherwise stay «oxirgi prixod» until the next real one.
  const [lastReceipt] = await db
    .select({ number: receipts.number, at: receipts.confirmedAt })
    .from(receipts)
    .where(and(eq(receipts.clientId, client.id), eq(receipts.status, 'confirmed')))
    .orderBy(desc(receipts.confirmedAt))
    .limit(1);

  // The Σ he asks the phone for: boxes, kg, m³ over what THIS person may see.
  let totalN = 0;
  let totalKg = 0;
  let totalM3 = 0;
  for (const s of standing.values()) {
    totalN += s.n;
    totalKg += Number(share(s.lotKg, s.lotBoxes, s.n, 1) ?? 0);
    totalM3 += Number(share(s.lotM3, s.lotBoxes, s.n, 3) ?? 0);
  }
  for (const tr of transit.values()) {
    totalN += tr.n;
    totalKg += tr.kg;
    totalM3 += tr.m3;
  }
  const jami =
    totalN > 0
      ? `Jami: ${totalN} karobka · ${totalKg.toFixed(1)} kg · ${totalM3.toFixed(3)} m³\n`
      : '';

  const phones = maySeePhones(actor, client.salesManagerId, totalN > 0)
    ? (Array.isArray(client.phones) ? client.phones : [])
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
        .map((p) => p.trim())
        .slice(0, 3)
    : [];
  const text =
    `👤 ${client.clientCode} · ${client.name}` +
    (phones.length ? ` · 📞 ${phones.join(', ')}` : '') +
    '\n' +
    jami +
    (lines.length ? `${lines.join('\n')}` : 'Hozircha yuk yo‘q') +
    (balance !== null
      ? `\n💰 Balans: ${money(balance)}${balance > 0.009 ? ' (qarz)' : ''}`
      : '') +
    (lastReceipt?.number
      ? `\nOxirgi prixod: ${lastReceipt.number}${
          lastReceipt.at ? ` (${dayIn(lastReceipt.at, OFFICE_TZ)})` : ''
        }`
      : '');
  return { text, code: client.clientCode, phones };
}

function outOfScope(): string {
  return 'Bu sizning omboringizda emas.';
}
