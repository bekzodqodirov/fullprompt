import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  calcExtras,
  calcFreightTariffs,
  calcGroups,
  calcRequestItems,
  calcRequests,
  calcVersions,
  clients,
  crmActivities,
  dealStages,
  deals,
  events,
  leads,
  notifications,
  roles,
  tasks,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { openCalcRequest } from '@/modules/wms/calc/service';
import {
  chainOf,
  quoteNoFor,
  registryCounts,
  registryRows,
  type RegistrySealedRow,
} from '@/modules/wms/calc/chain';
import {
  confirmAllGroups,
  createGroup,
  loadWorkspace,
  moveItemToGroup,
  recalcFromSealed,
  sealCalc,
  setFreightZone,
  setGroupRates,
  setItemBaza,
} from '@/modules/wms/calc/workspace';
import { addDays, tashkentDay } from '@/modules/platform/time/tashkent';
import { sawRev } from '../fixtures/calc-saw-rev';

/**
 * The correction CHAIN — what «V2» counts, and the registry that lists it.
 *
 * The owner: «qayta hisoblaganda V1 turibti … V2 bo'lib chiqishi kerak
 * emasmi? eski narxlar tarixi bo'lishi kerak emasmidi?» The stored
 * `version_no` counts seals of ONE request and a correction is a NEW request,
 * so the column reads 1 on every correction ever made — the first test pins
 * that premise on purpose, so the day somebody «fixes» the column the
 * derived number and the stored one are measured against each other.
 *
 * Fixtures are this file's own (#183): a sealed price writes onto the card.
 */
const SUFFIX = String(Date.now()).slice(-6);
let seq = 0;
const tag = () => `VEDC-${SUFFIX}-${(seq += 1)}`;

let actorId = '';
let clientId = '';
let clientCode = '';
let dealId = '';
let leadId = '';
let leadName = '';
const madeRequests: string[] = [];
const ctx = () => ({ actorId });
const NO_DISCOUNT = { discountUsd: 0, discountReason: null, bandOverrideMin: null, bandOverrideReason: null };

beforeAll(async () => {
  const [fixtureActor] = await db
    .insert(users)
    .values({
      phone: `+99892${String(Date.now()).slice(-7)}`,
      fullName: `VED chain fixture ${SUFFIX}`,
      passwordHash: 'x',
    })
    .returning();
  actorId = fixtureActor!.id;
  // A VED (review tests-completeness-20): a correction now lands in the queue
  // with a task, assigned to whoever priced the parent when they hold
  // `ved.docs` — so this file's corrections come back to its own actor
  // instead of becoming open tasks and Telegram rows on a SEEDED colleague,
  // which the e2e run on the same database would inherit (#154). A bare
  // fixture would fall to the rota.
  const ved = await db.query.roles.findFirst({ where: eq(roles.code, 'ved_manager') });
  await db.insert(userRoles).values({ userId: actorId, roleId: ved!.id }).onConflictDoNothing();

  clientCode = `VC${SUFFIX}`;
  const [client] = await db
    .insert(clients)
    .values({ clientCode, name: `VED chain client ${SUFFIX}` })
    .returning();
  clientId = client!.id;

  const stage = await db.query.dealStages.findFirst({ where: eq(dealStages.kind, 'open') });
  const [deal] = await db
    .insert(deals)
    .values({
      code: `VC-${SUFFIX}`,
      clientId,
      stageId: stage!.id,
      title: 'VED chain fixture',
      createdBy: actorId,
    })
    .returning();
  dealId = deal!.id;

  const leadStage = await db.execute<{ id: string }>(
    `SELECT id FROM lead_stages WHERE kind = 'open' ORDER BY sort_order LIMIT 1`,
  );
  leadName = `VED chain lead ${SUFFIX}`;
  const [lead] = await db
    .insert(leads)
    .values({ name: leadName, stageId: leadStage[0]!.id, createdBy: actorId })
    .returning();
  leadId = lead!.id;
});

afterAll(async () => {
  if (madeRequests.length > 0) {
    await db.delete(calcVersions).where(inArray(calcVersions.requestId, madeRequests));
    await db.delete(calcExtras).where(inArray(calcExtras.requestId, madeRequests));
    await db.delete(calcRequestItems).where(inArray(calcRequestItems.requestId, madeRequests));
    await db.delete(calcGroups).where(inArray(calcGroups.requestId, madeRequests));
    const rows = await db
      .select({ taskId: calcRequests.taskId })
      .from(calcRequests)
      .where(inArray(calcRequests.id, madeRequests));
    // Children before parents: a correction points at the request it
    // supersedes and the FK refuses the other order. Deleting in one
    // statement lets postgres order it — the FK is checked at the end.
    await db.delete(calcRequests).where(inArray(calcRequests.id, madeRequests));
    const taskIds = rows.map((r) => r.taskId).filter(Boolean) as string[];
    if (taskIds.length > 0) {
      await db.delete(events).where(inArray(events.entityId, taskIds));
      await db.delete(tasks).where(inArray(tasks.id, taskIds));
    }
  }
  // The pushes a correction now sends (TaskAssigned, CalcRecalc) — this
  // file's actor's own, never anybody else's.
  await db.delete(notifications).where(eq(notifications.userId, actorId));
  await db.delete(crmActivities).where(eq(crmActivities.entityId, leadId));
  await db.delete(crmActivities).where(eq(crmActivities.entityId, dealId));
  await db.delete(leads).where(eq(leads.id, leadId));
  await db.delete(deals).where(eq(deals.id, dealId));
  await db.update(clients).set({ active: false }).where(eq(clients.id, clientId));
  await db.update(users).set({ active: false }).where(eq(users.id, actorId));
  await pgClient.end();
});

async function open(overrides: Partial<Parameters<typeof openCalcRequest>[0]> = {}) {
  const result = await openCalcRequest(
    {
      intakeDoor: null,
      entityType: 'deal',
      entityId: dealId,
      section: 'podklyuch',
      fromCity: 'Yiwu',
      toCity: 'Toshkent',
      weightKg: 1500,
      volumeM3: 30,
      items: [{ name: `monitor ${tag()}`, quantity: 100 }],
      source: 'card',
      ...overrides,
    },
    ctx(),
  );
  madeRequests.push(result.id);
  return result;
}

/** A request priced end to end and SEALED. */
async function sealed(overrides: Partial<Parameters<typeof openCalcRequest>[0]> = {}) {
  const request = await open(overrides);
  const groupId = await createGroup(request.id, { label: 'Monitorlar', tnvedCode: '8528520000' }, ctx());
  const workspace = await loadWorkspace(request.id);
  for (const item of workspace!.ungrouped) {
    await moveItemToGroup(request.id, item.seq, groupId, ctx());
    await setItemBaza(request.id, item.seq, { bazaUsd: 20, basis: 'unit', source: 'typed' }, ctx());
  }
  await setGroupRates(
    groupId,
    { tnvedCode: '8528520000', dutyPct: 10, vatPct: 12, dutyFree: false, vatFree: false, source: 'typed' },
    ctx(),
  );
  await setFreightZone(request.id, 'cn', ctx());
  await confirmAllGroups(request.id, ctx(), await sawRev(request.id));
  await sealCalc(request.id, { ...NO_DISCOUNT, sawRev: await sawRev(request.id) }, ctx());
  return request.id;
}

/** A correction minted from `parentId` and sealed — the confirmation does
 * not travel (#767), so it is re-given before the seal. */
async function corrected(parentId: string) {
  const freshId = (await recalcFromSealed(parentId, ctx())).id;
  madeRequests.push(freshId);
  await confirmAllGroups(freshId, ctx(), await sawRev(freshId));
  await sealCalc(freshId, { ...NO_DISCOUNT, sawRev: await sawRev(freshId) }, ctx());
  return freshId;
}

const versionOf = async (requestId: string) =>
  (await db.query.calcVersions.findFirst({ where: eq(calcVersions.requestId, requestId) }))!;

describe('«V2» is the rank in the chain, not the stored counter', () => {
  it('a correction reads V2 and the old price keeps V1 — both from either end', async () => {
    const first = await sealed();
    const second = await corrected(first);

    // THE PREMISE: the stored column reads 1 on the correction. This is the
    // owner's «qayta hisoblaganda V1 turibti», kept as an assertion so a
    // later backfill cannot silently make two numbers mean one thing.
    const stored = await db.query.calcRequests.findFirst({ where: eq(calcRequests.id, second) });
    expect(stored!.currentVersionNo).toBe(1);

    const fromChild = await chainOf(second);
    expect(fromChild.map((v) => v.quoteNo)).toEqual([1, 2]);
    expect(fromChild.map((v) => v.requestId)).toEqual([first, second]);
    // Up-walk then down-walk: the parent answers the SAME chain.
    expect(await chainOf(first)).toEqual(fromChild);

    const [v1, v2] = fromChild;
    expect(v1!.superseded).toBe(true);
    expect(v1!.supersededByNo).toBe(2);
    expect(v1!.recalcOpen).toBe(false);
    expect(v2!.superseded).toBe(false);
    expect(v2!.supersededByNo).toBeNull();

    expect(await quoteNoFor((await versionOf(second)).id)).toBe(2);
    expect(await quoteNoFor((await versionOf(first)).id)).toBe(1);

    // Raw SQL hands timestamptz back as TEXT; the chain must hand back DATES,
    // and expiry must be decided on them — found in a browser as seven
    // FORMATTING_ERRORs, one per registry row, with every test green.
    expect(v1!.sealedAt).toBeInstanceOf(Date);
    expect(v1!.sealedAt.getTime()).toBeLessThanOrEqual(v2!.sealedAt.getTime());
    expect(v1!.expired).toBe(false);
    await db
      .update(calcVersions)
      .set({ validUntil: new Date(Date.now() - 86_400_000) })
      .where(eq(calcVersions.requestId, first));
    const [stale] = await chainOf(first);
    expect(stale!.expired).toBe(true);
    expect((await chainOf(first))[1]!.expired).toBe(false);
  });

  it('an OPEN correction is «qayta hisoblanmoqda» and takes no number', async () => {
    const first = await sealed();
    const draft = (await recalcFromSealed(first, ctx())).id;
    madeRequests.push(draft);

    const chain = await chainOf(first);
    expect(chain).toHaveLength(1);
    expect(chain[0]!.quoteNo).toBe(1);
    expect(chain[0]!.superseded).toBe(true);
    expect(chain[0]!.recalcOpen).toBe(true);
    expect(chain[0]!.supersededByNo).toBeNull();
    // And from the priceless child the chain is the same one link.
    expect(await chainOf(draft)).toEqual(chain);
    // A version that does not exist has no number, rather than 0.
    expect(await quoteNoFor('00000000-0000-0000-0000-000000000000')).toBeNull();
  });
});

describe('a correction starts from the chain\'s newest link', () => {
  it('refuses a SECOND child while the first is open — «finish that one»', async () => {
    const first = await sealed();
    const draft = (await recalcFromSealed(first, ctx())).id;
    madeRequests.push(draft);
    await expect(recalcFromSealed(first, ctx())).rejects.toMatchObject({ code: 'recalc_open' });
  });

  it('refuses a superseded parent — «recalc from the newest», which then works', async () => {
    const first = await sealed();
    const second = await corrected(first);
    await expect(recalcFromSealed(first, ctx())).rejects.toMatchObject({ code: 'recalc_superseded' });
    const third = (await recalcFromSealed(second, ctx())).id;
    madeRequests.push(third);
    expect((await chainOf(third)).map((v) => v.quoteNo)).toEqual([1, 2]);
  });

  // Deliberate edit (review tests-completeness-5): the parent may now be a
  // Готово ANSWER as well as a seal (10a), so the price-less refusal is named
  // for what it checks — `not_priced` — and each parent kind has its own code.
  it('refuses a request closed WITHOUT a price — `not_priced`', async () => {
    const request = await open();
    // Closed with no version and no answer — what a «lines» ending leaves.
    await db.update(calcRequests).set({ completedAt: new Date() }).where(eq(calcRequests.id, request.id));
    await expect(recalcFromSealed(request.id, ctx())).rejects.toMatchObject({ code: 'not_priced' });
  });

  it('refuses an OPEN parent (`not_closed`) and a HANDED-BACK one (`parent_returned`)', async () => {
    const live = await open();
    await expect(recalcFromSealed(live.id, ctx())).rejects.toMatchObject({ code: 'not_closed' });
    const back = await open();
    await db
      .update(calcRequests)
      .set({ completedAt: new Date(), completedVia: 'returned', returnReason: 'kam' })
      .where(eq(calcRequests.id, back.id));
    await expect(recalcFromSealed(back.id, ctx())).rejects.toMatchObject({ code: 'parent_returned' });
  });
});

describe('the registry', () => {
  // Sealed rows only: these tests are about the V-ranked list, and the
  // registry now carries answers beside them (8a — their own file).
  const mine = async (extra: Partial<Parameters<typeof registryRows>[0]> = {}) =>
    (
      await registryRows({ personId: actorId, leadNamesReadable: true, ...extra }, { noteSight: null })
    ).filter((r): r is RegistrySealedRow => r.kind === 'sealed');

  it('lists one row per SEALED version, newest first, and counts jobs apart from versions', async () => {
    const first = await sealed();
    const second = await corrected(first);

    const rows = await mine({ q: clientCode });
    const ours = rows.filter((r) => r.requestId === first || r.requestId === second);
    expect(ours.map((r) => r.requestId)).toEqual([second, first]);
    expect(ours.map((r) => r.quoteNo)).toEqual([2, 1]);
    expect(ours[0]!.cardLabel).toBe(`${clientCode} · VED chain client ${SUFFIX}`);
    expect(ours[0]!.entityType).toBe('deal');
    expect(ours[0]!.totalUsd).toBeGreaterThan(0);

    // The counts run over the SAME predicate as the rows — a chain is two
    // versions and ONE job.
    const counts = await registryCounts({ personId: actorId, leadNamesReadable: true, q: clientCode });
    const plain = await db
      .select({ id: calcVersions.id })
      .from(calcVersions)
      .where(eq(calcVersions.sealedBy, actorId));
    expect(counts.versions).toBe(plain.length);
    expect(counts.versions).toBe(rows.length);
    expect(counts.jobs).toBeLessThan(counts.versions);
  });

  it('a LEAD is named only for a reader who may open leads, and is not searchable otherwise', async () => {
    const onLead = await sealed({ entityType: 'lead', entityId: leadId });

    const readable = (await mine({ q: leadName })).filter((r) => r.requestId === onLead);
    expect(readable).toHaveLength(1);
    expect(readable[0]!.cardLabel).toBe(leadName);

    // The row is still LISTED (it is a sealed price the company gave), but
    // it carries no name — and the name finds nothing (#514).
    const blind = (await mine({ leadNamesReadable: false })).filter((r) => r.requestId === onLead);
    expect(blind).toHaveLength(1);
    expect(blind[0]!.cardLabel).toBeNull();
    expect((await mine({ leadNamesReadable: false, q: leadName })).some((r) => r.requestId === onLead)).toBe(false);
  });

  it('section and date filters run in SQL', async () => {
    const first = await sealed();
    expect((await mine({ section: 'yolkira' })).some((r) => r.requestId === first)).toBe(false);
    expect((await mine({ section: 'podklyuch' })).some((r) => r.requestId === first)).toBe(true);
    const tomorrow = addDays(tashkentDay(), 1);
    expect((await mine({ from: tomorrow })).some((r) => r.requestId === first)).toBe(false);
    const yesterday = addDays(tashkentDay(), -1);
    expect((await mine({ to: yesterday })).some((r) => r.requestId === first)).toBe(false);
    expect((await mine({ from: yesterday, to: tomorrow })).some((r) => r.requestId === first)).toBe(true);
  });
});

describe('a correction keeps the zone its parent was sealed on while that column stands (TARIF-ROYXAT §6, fixes MW-1)', () => {
  it('a mistyped zone with rows is carried; once its rows are gone the correction starts unpicked', async () => {
    // A private stray name (never a known zone — no other reader prices from it), dated in the past so today's
    // column is that row: his Horgos typed «xorgos» before the lists, not moved yet.
    const stray = `xg_${SUFFIX}`;
    await db.insert(calcFreightTariffs).values({
      zone: stray,
      minDensity: '1.00',
      maxDensity: null,
      priceUsd: '150.0000',
      perKg: false,
      effectiveDate: '2026-01-01',
    });
    try {
      const parent = await sealed();
      // The parent was sealed on the stray zone (a job priced before the zone lists were filtered).
      await db.update(calcRequests).set({ freightZone: stray }).where(eq(calcRequests.id, parent));
      const kept = (await recalcFromSealed(parent, ctx())).id;
      madeRequests.push(kept);
      const keptRow = await db.query.calcRequests.findFirst({ where: eq(calcRequests.id, kept) });
      expect(keptRow!.freightZone).toBe(stray);
      // …and the workspace still offers it on the correction's select, priced from its column.
      const ws = await loadWorkspace(kept);
      expect(ws!.zones).toContain(stray);

      const gone = await sealed();
      await db.update(calcRequests).set({ freightZone: `${stray}_gone` }).where(eq(calcRequests.id, gone));
      const unpicked = (await recalcFromSealed(gone, ctx())).id;
      madeRequests.push(unpicked);
      const unpickedRow = await db.query.calcRequests.findFirst({ where: eq(calcRequests.id, unpicked) });
      expect(unpickedRow!.freightZone).toBeNull();

      // A known zone is carried whatever it holds.
      const known = await sealed();
      const plain = (await recalcFromSealed(known, ctx())).id;
      madeRequests.push(plain);
      expect((await db.query.calcRequests.findFirst({ where: eq(calcRequests.id, plain) }))!.freightZone).toBe('cn');
    } finally {
      await db.delete(calcFreightTariffs).where(eq(calcFreightTariffs.zone, stray));
    }
  });
});

