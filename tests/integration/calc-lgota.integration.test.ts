import 'dotenv/config';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  auditLog,
  calcGroups,
  calcLgotas,
  calcRequestItems,
  calcRequests,
  clients,
  deals,
  dealStages,
  events,
  tasks,
  users,
} from '@/modules/platform/db/schema';
import {
  checkLgota,
  lgotasForCodes,
  listLgotas,
  saveLgota,
  setLgotaActive,
  type LgotaInput,
} from '@/modules/wms/calc/lgota';
import { applyLgota } from '@/modules/wms/calc/lgota-apply';
import { lgotaSeedRows } from '@/modules/wms/calc/lgota-seed';
import { openCalcRequest } from '@/modules/wms/calc/service';
import { confirmGroup, loadWorkspace, saveTable } from '@/modules/wms/calc/workspace';
import { sawRevOfGroup } from '../fixtures/calc-saw-rev';

/**
 * 0173 — the lgota dictionary against a real database: the calculation SHOWS
 * what an act says, a person's press lowers the duty through the ordinary
 * rate door, and a deploy never undoes the VED's own correction.
 *
 * The rows are CONFIGURATION for every later calculation (#183): this file's
 * own are deleted in afterAll and the one seeded row it edits is put back.
 */
const SUFFIX = String(Date.now()).slice(-6);
const JACKET = '6101200000'; // the book: 20 %, at least $3 a piece
let actorId = '';
let dealId = '';
let clientId = '';
const requests: string[] = [];
const lgotas: string[] = [];
const ctx = () => ({ actorId });

beforeAll(async () => {
  const [actor] = await db
    .insert(users)
    .values({
      phone: `+99893${String(Date.now()).slice(-7)}`,
      fullName: `VED lgota fixture ${SUFFIX}`,
      passwordHash: 'x',
    })
    .returning();
  actorId = actor!.id;
  const [client] = await db
    .insert(clients)
    .values({ clientCode: `VL${SUFFIX}`, name: `VED lgota fixture ${SUFFIX}` })
    .returning();
  clientId = client!.id;
  const stage = await db.query.dealStages.findFirst({ where: eq(dealStages.kind, 'open') });
  const [deal] = await db
    .insert(deals)
    .values({ code: `VL-${SUFFIX}`, clientId, stageId: stage!.id, title: 'VED lgota fixture', createdBy: actorId })
    .returning();
  dealId = deal!.id;
});

afterAll(async () => {
  if (lgotas.length > 0) await db.delete(calcLgotas).where(inArray(calcLgotas.id, lgotas));
  if (requests.length > 0) {
    await db.delete(calcRequestItems).where(inArray(calcRequestItems.requestId, requests));
    await db.delete(calcGroups).where(inArray(calcGroups.requestId, requests));
    const gone = await db
      .delete(calcRequests)
      .where(inArray(calcRequests.id, requests))
      .returning({ taskId: calcRequests.taskId });
    const taskIds = gone.map((r) => r.taskId).filter((id): id is string => id !== null);
    if (taskIds.length > 0) {
      await db.delete(events).where(inArray(events.entityId, taskIds));
      await db.delete(tasks).where(inArray(tasks.id, taskIds));
    }
  }
  if (dealId) await db.delete(deals).where(eq(deals.id, dealId));
  if (clientId) await db.update(clients).set({ active: false }).where(eq(clients.id, clientId));
  if (actorId) await db.update(users).set({ active: false }).where(eq(users.id, actorId));
  await pgClient.end();
});

const input = (over: Partial<LgotaInput> = {}): LgotaInput => ({
  codePrefix: '610120',
  exceptPrefixes: [],
  dutyPct: 0,
  vatFree: false,
  goods: null,
  condition: null,
  act: `Sinov qarori ${SUFFIX}`,
  actUrl: null,
  validFrom: '2026-01-01',
  validTo: null,
  ...over,
});
async function mint(over: Partial<LgotaInput> = {}) {
  const id = await saveLgota(null, input(over), ctx());
  lgotas.push(id);
  return id;
}

/** One priced line of a hundred jackets at $10: the book's duty is $300 (the
 * $3 floor), 20 % of $1000 being less. */
async function jackets(code = JACKET) {
  const { id } = await openCalcRequest(
    {
      intakeDoor: null,
      entityType: 'deal',
      entityId: dealId,
      section: 'rastamojka',
      weightKg: 50,
      volumeM3: 1,
      items: [{ name: `kurtka VL${SUFFIX}`, quantity: 100, weightKg: 50, tnvedCode: code }],
      source: 'card',
    },
    ctx(),
  );
  requests.push(id);
  await saveTable(id, { items: [], adds: [] }, ctx());
  const [item] = await db.select().from(calcRequestItems).where(eq(calcRequestItems.requestId, id));
  await saveTable(
    id,
    { items: [{ id: item!.id, seq: item!.seq, bazaUsd: 10, bazaBasis: 'unit' }], adds: [] },
    ctx(),
  );
  return id;
}
const groupOf = async (id: string) => (await loadWorkspace(id))!.groups[0]!;

describe('the calculation shows a lgota and never takes it by itself', () => {
  it('names the act beside the book’s own duty', async () => {
    const lgota = await mint({ condition: 'faqat sinov uchun' });
    const id = await jackets();
    const group = await groupOf(id);
    expect(group.lgotas.find((l) => l.id === lgota)).toMatchObject({
      dutyPct: 0,
      condition: 'faqat sinov uchun',
      state: 'active',
      checked: true,
    });
    expect(group).toMatchObject({ dutyFree: false, dutyMode: 'max', dutyPct: 20, dutySpecific: 3 });
  });

  it('is silent on a neighbour code, an excepted code and a row switched off', async () => {
    const cut = await mint({ codePrefix: '6101', exceptPrefixes: ['61012000'] });
    const off = await mint();
    await setLgotaActive(off, false, ctx());
    const found = await lgotasForCodes([JACKET, '6101300000', '6201200000'], '2026-12-28');
    const ids = (code: string) => found.get(code)!.map((l) => l.id);
    expect(ids(JACKET)).not.toContain(cut);
    expect(ids(JACKET)).not.toContain(off);
    expect(ids('6101300000')).toContain(cut);
    expect(ids('6201200000')).not.toContain(cut);
  });
});

describe('«Lgotani qo‘llash»', () => {
  it('a zero duty ticks the exemption, keeps VAT, and takes the ✅ back', async () => {
    const lgota = await mint();
    const id = await jackets();
    const before = await groupOf(id);
    await confirmGroup(before.id, ctx(), 'single', await sawRevOfGroup(before.id));
    expect((await groupOf(id)).confirmedAt).not.toBeNull();

    await applyLgota(before.id, lgota, ctx());
    const after = await groupOf(id);
    expect(after).toMatchObject({ dutyFree: true, vatFree: false, vatPct: 12, confirmedAt: null });
    expect(after.note).toContain('Sinov qarori');
  });

  it('a lower duty replaces the percentage AND the «at least $3» half', async () => {
    const lgota = await mint({ dutyPct: 5 });
    const id = await jackets();
    await applyLgota((await groupOf(id)).id, lgota, ctx());
    expect(await groupOf(id)).toMatchObject({
      dutyPct: 5,
      dutyMode: 'advalor',
      dutySpecific: null,
      dutyUnit: null,
      dutyFree: false,
    });
  });

  it('refuses an ended act, a row switched off, and a row about another code', async () => {
    // Yesterday: still SHOWN beside the code, so only the state refuses it.
    const ended = await mint({ validTo: tashkentDay(new Date(Date.now() - 86_400_000)) });
    const other = await mint({ codePrefix: '7605' });
    const off = await mint();
    await setLgotaActive(off, false, ctx());
    const group = await groupOf(await jackets());
    for (const row of [ended, other, off]) {
      await expect(applyLgota(group.id, row, ctx())).rejects.toThrow('lgota_gone');
    }
    expect((await groupOf(requests.at(-1)!)).dutyFree).toBe(false);
  });
});

describe('the dictionary', () => {
  it('refuses what a calculation could not read, in a word each', async () => {
    const cases: [Partial<LgotaInput>, string][] = [
      [{ codePrefix: '6' }, 'lgota_code'],
      [{ codePrefix: '6101 20' }, 'lgota_code'],
      [{ exceptPrefixes: ['6201'] }, 'lgota_except'],
      [{ exceptPrefixes: ['610120'] }, 'lgota_except'],
      [{ dutyPct: null }, 'lgota_empty'],
      [{ dutyPct: 101 }, 'rate_range'],
      [{ dutyPct: Number.NaN }, 'rate_range'],
      [{ act: '  ' }, 'lgota_act'],
      [{ actUrl: 'javascript:alert(1)' }, 'lgota_url'],
      [{ validTo: '2026-02-30' }, 'lgota_dates'],
      [{ validTo: '2025-12-31' }, 'lgota_dates'],
    ];
    for (const [over, code] of cases) {
      await expect(saveLgota(null, input(over), ctx()), code).rejects.toThrow(code);
    }
  });

  it('a code search finds the rows that cover it and the rows inside it', async () => {
    const wide = await mint({ codePrefix: '61' });
    const exact = await mint({ codePrefix: JACKET });
    const under = await listLgotas(JACKET);
    expect(under.rows.map((r) => r.id)).toEqual(expect.arrayContaining([wide, exact]));
    const inside = await listLgotas('6101');
    expect(inside.rows.map((r) => r.id)).toEqual(expect.arrayContaining([wide, exact]));
    expect((await listLgotas('7605')).rows.map((r) => r.id)).not.toContain(wide);
  });

  it('a deploy adds what is missing and leaves the VED’s correction alone', async () => {
    const key = 'tmp2026:7605110000';
    const seed = () =>
      db.insert(calcLgotas).values(lgotaSeedRows()).onConflictDoNothing({ target: [calcLgotas.seedKey] });
    await seed();
    const mine = () => db.query.calcLgotas.findFirst({ where: eq(calcLgotas.seedKey, key) });
    const original = (await mine())!;
    try {
      await saveLgota(
        original.id,
        input({ codePrefix: '7605110000', dutyPct: 0, validTo: '2027-12-31', act: original.act }),
        ctx(),
      );
      await seed();
      expect(await mine()).toMatchObject({ validTo: '2027-12-31', checkedBy: actorId });
      const [count] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(calcLgotas)
        .where(sql`${calcLgotas.seedKey} IS NOT NULL`);
      expect(count!.n).toBe(lgotaSeedRows().length);
    } finally {
      const { id, ...values } = original;
      await db.update(calcLgotas).set(values).where(eq(calcLgotas.id, id));
    }
  });

  it('«Tekshirdim» names its person and lands in the history', async () => {
    const id = await mint();
    await db.update(calcLgotas).set({ checkedBy: null, checkedAt: null }).where(eq(calcLgotas.id, id));
    await checkLgota(id, ctx());
    const row = await db.query.calcLgotas.findFirst({ where: eq(calcLgotas.id, id) });
    expect(row).toMatchObject({ checkedBy: actorId });
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, id));
    expect(audits.map((a) => a.action).sort()).toEqual(['create', 'update']);
  });
});
