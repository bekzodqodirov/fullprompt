import 'dotenv/config';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/modules/platform/db/client';
import {
  boxes,
  calcOffers,
  calcRequestReceipts,
  calcRequests,
  calcVersions,
  clients,
  deals,
  dealStages,
  leads,
  leadStages,
  receiptLots,
  receipts,
  users,
} from '@/modules/platform/db/schema';
import { ownDealOf } from '@/modules/wms/finance/truck-deal';
import { quoteWriterFor, writerWroteCard } from '@/modules/wms/crm/service';
import {
  bitimsizCargoSql,
  calcStatesFor,
  calcStateOptions,
  type CalcStateFacts,
} from '@/modules/wms/receipts/calc-state';
import { ownDealSql } from '@/modules/wms/receipts/deal-state';

/**
 * «Bitimsiz / hisobsiz yuk» — the ONE sentence (0153, docs/TAX-REFUND-BITIMSIZ.md
 * §J7), on LITERAL fixtures: every state the judge named, the own-deal twin
 * against `ownDealOf`, and the card's writer twin against `quoteWriterFor` +
 * `writerWroteCard` on every fixture deal — so the SQL and the JS can never
 * disagree about who wrote a card's number.
 */
const SUFFIX = String(Date.now()).slice(-7);
let n = 0;
const next = () => (n += 1);

let userId = '';
let clientA = '';
let clientB = '';
let warehouseId = '';
let openStage = '';
let openLeadStage = '';
const madeDeals: string[] = [];
const madeReceipts: string[] = [];
const madeRequests: string[] = [];
const madeLeads: string[] = [];
const madeClients: string[] = [];

const at = (day: number) => new Date(Date.UTC(2026, 10, day, 9, 0, 0));

async function mkDeal(clientId: string, quoted: number | null = null): Promise<string> {
  const [row] = await db
    .insert(deals)
    .values({
      code: `BZS-${SUFFIX}-${next()}`,
      clientId,
      stageId: openStage,
      createdBy: userId,
      quotedAmount: quoted === null ? null : quoted.toFixed(2),
      quotedCurrency: quoted === null ? null : 'USD',
    })
    .returning({ id: deals.id });
  madeDeals.push(row!.id);
  return row!.id;
}

async function mkReceipt(
  clientId: string,
  dealId: string | null,
  opts: { boxStatus?: string; voided?: boolean } = {},
): Promise<string> {
  const [r] = await db
    .insert(receipts)
    .values({
      number: `BZS-R-${SUFFIX}-${next()}`,
      warehouseId,
      clientId,
      dealId,
      status: opts.voided ? 'voided' : 'confirmed',
      confirmedAt: new Date(),
      createdBy: userId,
      ...(opts.voided ? { voidedAt: new Date(), voidReason: 'test' } : {}),
    })
    .returning({ id: receipts.id });
  madeReceipts.push(r!.id);
  const [lot] = await db
    .insert(receiptLots)
    .values({
      receiptId: r!.id,
      seq: 1,
      productNameZh: '货',
      boxCount: 1,
      totalWeightKg: '10',
      totalVolumeM3: '0.1',
    })
    .returning({ id: receiptLots.id });
  await db.insert(boxes).values({
    lotId: lot!.id,
    shortCode: `BZ${SUFFIX}${next()}`,
    seqInLot: 1,
    status: opts.boxStatus ?? 'in_stock',
    currentWarehouseId: warehouseId,
  });
  return r!.id;
}

async function mkRequest(
  entityId: string,
  opts: {
    entityType?: 'deal' | 'lead';
    completedVia?: 'task' | 'returned' | 'sealed' | null;
    answer?: number;
    supersedes?: string;
    seal?: { total: number; at: Date };
    requestedAt?: Date;
    completedAt?: Date;
  } = {},
): Promise<string> {
  const completed = opts.completedVia ? (opts.completedAt ?? new Date()) : null;
  const [row] = await db
    .insert(calcRequests)
    .values({
      entityType: opts.entityType ?? 'deal',
      entityId,
      requestedBy: userId,
      itemCount: 0,
      dueAt: new Date(),
      requestedAt: opts.requestedAt ?? new Date(),
      completedAt: completed,
      completedBy: completed ? userId : null,
      completedVia: opts.completedVia ?? null,
      answerAmount: opts.answer === undefined ? null : opts.answer.toFixed(2),
      answerCurrency: opts.answer === undefined ? null : 'USD',
      supersedesRequestId: opts.supersedes ?? null,
      currentVersionNo: opts.seal ? 1 : 0,
      section: 'rastamojka',
    })
    .returning({ id: calcRequests.id });
  madeRequests.push(row!.id);
  if (opts.seal) {
    await db.insert(calcVersions).values({
      requestId: row!.id,
      versionNo: 1,
      sealedBy: userId,
      sealedAt: opts.seal.at,
      validUntil: new Date(opts.seal.at.getTime() + 30 * 86_400_000),
      section: 'rastamojka',
      totalUsd: opts.seal.total.toFixed(2),
    });
  }
  return row!.id;
}

async function versionOf(requestId: string): Promise<string> {
  const [v] = await db.select({ id: calcVersions.id }).from(calcVersions).where(eq(calcVersions.requestId, requestId));
  return v!.id;
}

async function mkOffer(dealId: string, versionId: string, price: number, offeredAt: Date): Promise<void> {
  await db.insert(calcOffers).values({
    versionId,
    entityType: 'deal',
    entityId: dealId,
    clientPriceUsd: price.toFixed(2),
    locale: 'uz',
    text: 'offer',
    offeredBy: userId,
    offeredAt,
  });
}

async function stateOf(receiptId: string): Promise<CalcStateFacts> {
  const opts = await calcStateOptions();
  const got = await calcStatesFor(db, [receiptId], opts);
  return got.get(receiptId)!;
}

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99893${SUFFIX}`, fullName: `Bitimsiz fixture ${SUFFIX}`, passwordHash: 'x' })
    .returning({ id: users.id });
  userId = u!.id;
  const [a] = await db.insert(clients).values({ clientCode: `BA${SUFFIX}`, name: `Bitimsiz A ${SUFFIX}` }).returning();
  clientA = a!.id;
  const [b] = await db.insert(clients).values({ clientCode: `BB${SUFFIX}`, name: `Bitimsiz B ${SUFFIX}` }).returning();
  clientB = b!.id;
  const wh = await db.query.warehouses.findFirst();
  warehouseId = wh!.id;
  openStage = (await db.query.dealStages.findFirst({ where: eq(dealStages.kind, 'open') }))!.id;
  openLeadStage = (await db.query.leadStages.findFirst({ where: eq(leadStages.kind, 'open') }))!.id;
});

afterAll(async () => {
  if (madeRequests.length) {
    if (madeDeals.length) await db.delete(calcOffers).where(inArray(calcOffers.entityId, madeDeals));
    await db.delete(calcRequestReceipts).where(inArray(calcRequestReceipts.requestId, madeRequests));
    await db.delete(calcVersions).where(inArray(calcVersions.requestId, madeRequests));
    await db.update(calcRequests).set({ supersedesRequestId: null }).where(inArray(calcRequests.id, madeRequests));
    await db.delete(calcRequests).where(inArray(calcRequests.id, madeRequests));
  }
  if (madeReceipts.length) {
    const lots = await db.select({ id: receiptLots.id }).from(receiptLots).where(inArray(receiptLots.receiptId, madeReceipts));
    if (lots.length) await db.delete(boxes).where(inArray(boxes.lotId, lots.map((l) => l.id)));
    await db.delete(receiptLots).where(inArray(receiptLots.receiptId, madeReceipts));
    await db.delete(receipts).where(inArray(receipts.id, madeReceipts));
  }
  if (madeLeads.length) await db.delete(leads).where(inArray(leads.id, madeLeads));
  if (madeDeals.length) await db.delete(deals).where(inArray(deals.id, madeDeals));
  await db.delete(clients).where(inArray(clients.id, [clientA, clientB, ...madeClients]));
  // An audited fixture user is never deleted (audit_log FK) — this one wrote nothing audited.
  await db.delete(users).where(eq(users.id, userId));
});

describe('the sentence, state by state (§J7)', () => {
  it('no deal → ❌', async () => {
    const r = await mkReceipt(clientA, null);
    expect((await stateOf(r)).state).toBe('no_deal');
  });

  it('a deal of ANOTHER client on the row is no deal of this prixod (ownDealSql agrees with ownDealOf)', async () => {
    const foreign = await mkDeal(clientB, 500);
    const r = await mkReceipt(clientA, foreign);
    expect((await stateOf(r)).state).toBe('no_deal');
    expect(ownDealOf({ dealId: foreign, dealClientId: clientB }, clientA)).toBeNull();
    const [row] = (await db.execute(sql`
      SELECT EXISTS (SELECT 1 FROM deals d WHERE ${ownDealSql('r', 'd')}) AS own FROM receipts r WHERE r.id = ${r}::uuid
    `)) as unknown as { own: boolean }[];
    expect(row!.own).toBe(false);
    const ownDeal = await mkDeal(clientA);
    const r2 = await mkReceipt(clientA, ownDeal);
    const [row2] = (await db.execute(sql`
      SELECT EXISTS (SELECT 1 FROM deals d WHERE ${ownDealSql('r', 'd')}) AS own FROM receipts r WHERE r.id = ${r2}::uuid
    `)) as unknown as { own: boolean }[];
    expect(row2!.own).toBe(true);
    expect(ownDealOf({ dealId: ownDeal, dealClientId: clientA }, clientA)).not.toBeNull();
  });

  it('own deal, no request, no price → ⚠️ «narx yo‘q»', async () => {
    const d = await mkDeal(clientA);
    const s = await stateOf(await mkReceipt(clientA, d));
    expect(s.state).toBe('no_calc');
    expect(s.typed).toBe(false);
    expect(s.dealId).toBe(d);
  });

  it('own deal with a hand-typed price → ⚠️ «qo‘lda yozilgan»', async () => {
    const d = await mkDeal(clientA, 800);
    const s = await stateOf(await mkReceipt(clientA, d));
    expect(s.state).toBe('no_calc');
    expect(s.typed).toBe(true);
  });

  it('an open request on the own deal → ⏳', async () => {
    const d = await mkDeal(clientA);
    await mkRequest(d);
    expect((await stateOf(await mkReceipt(clientA, d))).state).toBe('in_calc');
  });

  it('sealed, card untouched → ok; then a hand-typed figure → ⚠️ «qo‘lda»', async () => {
    const d = await mkDeal(clientA, 1200);
    await mkRequest(d, { completedVia: 'sealed', seal: { total: 1200, at: at(2) } });
    const r = await mkReceipt(clientA, d);
    expect((await stateOf(r)).state).toBe('ok');
    await db.update(deals).set({ quotedAmount: '1500.00' }).where(eq(deals.id, d));
    const s = await stateOf(r);
    expect(s.state).toBe('no_calc');
    expect(s.typed).toBe(true);
  });

  it('sealed, a correction handed back with no price, card untouched → ok', async () => {
    const d = await mkDeal(clientA, 900);
    const parent = await mkRequest(d, { completedVia: 'sealed', seal: { total: 900, at: at(3) } });
    await mkRequest(d, { completedVia: 'returned', supersedes: parent });
    expect((await stateOf(await mkReceipt(clientA, d))).state).toBe('ok');
  });

  it('an open correction → ⏳ (checked before ok)', async () => {
    const d = await mkDeal(clientA, 700);
    const parent = await mkRequest(d, { completedVia: 'sealed', seal: { total: 700, at: at(4) } });
    await mkRequest(d, { supersedes: parent });
    expect((await stateOf(await mkReceipt(clientA, d))).state).toBe('in_calc');
  });

  it('an answer («Готово») only, with a typed figure beside it → ok', async () => {
    const d = await mkDeal(clientA, 333);
    await mkRequest(d, { completedVia: 'task', answer: 450 });
    expect((await stateOf(await mkReceipt(clientA, d))).state).toBe('ok');
  });

  it('an answer a correction superseded (handed back) is no longer the price → ⚠️', async () => {
    const d = await mkDeal(clientA, 333);
    const parent = await mkRequest(d, { completedVia: 'task', answer: 450 });
    await mkRequest(d, { completedVia: 'returned', supersedes: parent });
    expect((await stateOf(await mkReceipt(clientA, d))).state).toBe('no_calc');
  });

  it('a released offer newer than the seal wrote the card → ok; the seal’s figure under it reads typed', async () => {
    const d = await mkDeal(clientA, 1300);
    const req = await mkRequest(d, { completedVia: 'sealed', seal: { total: 1000, at: at(5) } });
    await mkOffer(d, await versionOf(req), 1300, at(6));
    const r = await mkReceipt(clientA, d);
    expect((await stateOf(r)).state).toBe('ok');
    await db.update(deals).set({ quotedAmount: '1000.00' }).where(eq(deals.id, d));
    expect((await stateOf(r)).state).toBe('no_calc');
  });

  it('a request this prixod was SENT to, answered, but left behind on ANOTHER deal by a re-file: no word about this deal → ⚠️', async () => {
    // §J7's sent-from clause, withdrawn by the as-built review: it read `ok` on a deal the
    // prixod had been re-filed onto, with no price or a hand-typed one (his 9a warns those).
    const d2 = await mkDeal(clientA);
    const d1 = await mkDeal(clientA);
    const r = await mkReceipt(clientA, d2);
    const req = await mkRequest(d1, { completedVia: 'task', answer: 999 });
    await db.insert(calcRequestReceipts).values({ requestId: req, receiptId: r, sentBy: userId });
    const s = await stateOf(r);
    expect(s.state).toBe('no_calc');
    expect(s.typed).toBe(false);
    await db.update(deals).set({ quotedAmount: '50.00', quotedCurrency: 'USD' }).where(eq(deals.id, d2));
    expect((await stateOf(r)).state).toBe('no_calc');
  });

  it('an answer a LATER seal on the same card outranked: the sealed figure overwritten by hand → ⚠️ «qo‘lda» (his 9a)', async () => {
    const d = await mkDeal(clientA, 1200);
    await mkRequest(d, { completedVia: 'task', answer: 450, completedAt: at(1) });
    await mkRequest(d, { completedVia: 'sealed', seal: { total: 1200, at: at(5) }, completedAt: at(5) });
    const r = await mkReceipt(clientA, d);
    expect((await stateOf(r)).state).toBe('ok');
    await db.update(deals).set({ quotedAmount: '900.00' }).where(eq(deals.id, d));
    const s = await stateOf(r);
    expect(s.state).toBe('no_calc');
    expect(s.typed).toBe(true);
  });

  it('an answer a NEWER answer outranked stands no more, even when the newer one was handed back → ⚠️', async () => {
    // The clause's own case (the review of the fixes): the newer answer is superseded by a
    // correction handed back with no price, so no answer on the card stands at all.
    const d = await mkDeal(clientA);
    await mkRequest(d, { completedVia: 'task', answer: 450, completedAt: at(1) });
    const newer = await mkRequest(d, { completedVia: 'task', answer: 610, completedAt: at(2) });
    await mkRequest(d, { completedVia: 'returned', supersedes: newer, completedAt: at(3) });
    const r = await mkReceipt(clientA, d);
    const s = await stateOf(r);
    expect(s.state).toBe('no_calc');
    expect(s.typed).toBe(false);
    await db.update(deals).set({ quotedAmount: '333.00', quotedCurrency: 'USD' }).where(eq(deals.id, d));
    const typed = await stateOf(r);
    expect(typed.state).toBe('no_calc');
    expect(typed.typed).toBe(true);
  });

  it('…and does not over-warn: a newer answer that stands is a price of its own → ok', async () => {
    const d = await mkDeal(clientA, 610);
    await mkRequest(d, { completedVia: 'task', answer: 450, completedAt: at(1) });
    await mkRequest(d, { completedVia: 'task', answer: 610, completedAt: at(2) });
    expect((await stateOf(await mkReceipt(clientA, d))).state).toBe('ok');
  });

  it('a won or lost own deal → `closed`: the price question is closed — never warned, listed or offered «🧮»', async () => {
    const [won] = await db.select({ id: dealStages.id }).from(dealStages).where(eq(dealStages.kind, 'won')).limit(1);
    const d = await mkDeal(clientA, 777);
    await db.update(deals).set({ stageId: won!.id }).where(eq(deals.id, d));
    const r = await mkReceipt(clientA, d);
    const s = await stateOf(r);
    expect(s.state).toBe('closed');
    expect(s.dealId).toBe(d);
    // …even with an OPEN request on it: closed is asked before ⏳.
    await mkRequest(d);
    expect((await stateOf(r)).state).toBe('closed');
  });
});

describe('`elsewhere` — the client’s calculation on another card (§J7)', () => {
  it('a deal-less prixod whose client has another OPEN deal with an open request → ⏳ there, never a figure', async () => {
    const r = await mkReceipt(clientB, null);
    const other = await mkDeal(clientB);
    await mkRequest(other, { requestedAt: at(7) });
    const s = await stateOf(r);
    expect(s.state).toBe('no_deal');
    expect(s.elsewhere).toMatchObject({ kind: 'deal', id: other, state: 'open' });
    expect(Object.keys(s.elsewhere!).sort()).toEqual(['id', 'kind', 'label', 'ownerName', 'state']);
  });

  it('an open LEAD about the client carrying an answered request → ✔ on the lead', async () => {
    const [c] = await db.insert(clients).values({ clientCode: `BC${SUFFIX}`, name: `Bitimsiz C ${SUFFIX}` }).returning();
    madeClients.push(c!.id);
    const r = await mkReceipt(c!.id, null);
    const [lead] = await db
      .insert(leads)
      .values({ name: `Lid ${SUFFIX}`, stageId: openLeadStage, createdBy: userId, clientId: c!.id })
      .returning({ id: leads.id });
    madeLeads.push(lead!.id);
    await mkRequest(lead!.id, { entityType: 'lead', completedVia: 'task', answer: 120 });
    const s = await stateOf(r);
    expect(s.elsewhere).toMatchObject({ kind: 'lead', id: lead!.id, state: 'done' });
  });

  it('a request handed back with no price is not «elsewhere»', async () => {
    const [c] = await db.insert(clients).values({ clientCode: `BD${SUFFIX}`, name: `Bitimsiz D ${SUFFIX}` }).returning();
    madeClients.push(c!.id);
    const r = await mkReceipt(c!.id, null);
    const other = await mkDeal(c!.id);
    await mkRequest(other, { completedVia: 'returned' });
    expect((await stateOf(r)).elsewhere).toBeNull();
  });
});

describe('which prixods the sentence is about (his 10a / 11a)', () => {
  const about = async (receiptId: string) => {
    const [row] = (await db.execute(sql`
      SELECT ${bitimsizCargoSql('r')} AS about FROM receipts r WHERE r.id = ${receiptId}::uuid
    `)) as unknown as { about: boolean }[];
    return row!.about;
  };
  it('a live carton anywhere counts; handed over or voided does not', async () => {
    expect(await about(await mkReceipt(clientA, null, { boxStatus: 'in_transit' }))).toBe(true);
    expect(await about(await mkReceipt(clientA, null, { boxStatus: 'ready_for_pickup' }))).toBe(true);
    expect(await about(await mkReceipt(clientA, null, { boxStatus: 'issued' }))).toBe(false);
    expect(await about(await mkReceipt(clientA, null, { voided: true }))).toBe(false);
  });
});

describe('the card’s writer — SQL twin against quoteWriterFor + writerWroteCard', () => {
  it('agrees on every fixture deal of this file', async () => {
    const rows = await db
      .select({ id: deals.id, quoted: deals.quotedAmount })
      .from(deals)
      .where(inArray(deals.id, madeDeals));
    expect(rows.length).toBeGreaterThan(8);
    for (const d of rows) {
      const js = writerWroteCard(await quoteWriterFor('deal', d.id), d.quoted);
      const [row] = (await db.execute(sql`
        SELECT ${(await import('@/modules/wms/crm/service')).cardWrittenByCalcSql(sql`${d.id}::uuid`, sql`(SELECT quoted_amount FROM deals WHERE id = ${d.id}::uuid)`)} AS wrote
      `)) as unknown as { wrote: boolean }[];
      expect(row!.wrote, d.id).toBe(js);
    }
  });
});
