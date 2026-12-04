import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The press reads a session; this file stands in for it (and for Next's cache
// and the job queue) and for nothing else — refile-door-actions' shape.
const session = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
vi.mock('@/modules/platform/auth/session', async (original) => ({
  ...(await original<typeof import('@/modules/platform/auth/session')>()),
  getSessionUser: async () => session.user,
  requestMeta: async () => ({ ip: null, userAgent: 'hisob-send.integration' }),
}));
vi.mock('next/cache', async (original) => ({
  ...(await original<typeof import('next/cache')>()),
  revalidatePath: () => {},
}));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: async () => null,
}));

import { db, pgClient } from '@/modules/platform/db/client';
import { sendToCalcAction, type HisobSendInput } from '@/app/(protected)/receipts/[id]/hisob/actions';
import { calcStateOptions, calcStatesFor } from '@/modules/wms/receipts/calc-state';
import { calcSendGoodsFor, hisobDealsFor, hisobPrixodFor } from '@/modules/wms/receipts/calc-send';
import { hisobDealsSeen, hisobOwnIn, type HisobOwnDeal } from '@/modules/wms/deals/hisob-choice';
import { DealError, linkReceipt } from '@/modules/wms/deals/service';
import { CalcError, openCalcRequest } from '@/modules/wms/calc/service';

/**
 * «🧮 Hisoblatishga yuborish» — the PRESS, through the real action
 * (0153, docs/TAX-REFUND-BITIMSIZ.md §J9): who owns the deal it opens, a twin
 * of the press, the deals it may and may not use, the doors that refuse, and
 * the goods it hands the VED. Every fixture is this file's own (never GS777,
 * never a seeded deal); people who wrote an audit row are deactivated.
 */
const SUFFIX = String(Date.now()).slice(-6);
let n = 0;
const tag = () => `${SUFFIX}${(n += 1)}`;

const people = { seller: '', colleague: '', logist: '', ved: '' };
let cnWarehouse = '';
let uzWarehouse = '';
let stage = '';
let closedStage = '';
const made = { clients: [] as string[], receipts: [] as string[], deals: [] as string[], leads: [] as string[] };

async function person(name: string, role: string): Promise<string> {
  const [row] = (await db.execute(sql`
    INSERT INTO users (id, phone, full_name, password_hash)
    VALUES (gen_random_uuid(), ${`+99893${String(Date.now()).slice(-6)}${n++ % 10}`}, ${`${name} ${SUFFIX}`}, 'x')
    RETURNING id`)) as unknown as { id: string }[];
  await db.execute(sql`
    INSERT INTO user_roles (user_id, role_id) SELECT ${row!.id}::uuid, r.id FROM roles r WHERE r.code = ${role}`);
  return row!.id;
}

async function signIn(id: string) {
  const [row] = (await db.execute(sql`SELECT id, phone, username, full_name, locale FROM users WHERE id = ${id}::uuid`)) as unknown as {
    id: string;
    phone: string;
    username: string | null;
    full_name: string;
    locale: string;
  }[];
  session.user = {
    id: row!.id,
    phone: row!.phone,
    username: row!.username,
    fullName: row!.full_name,
    locale: row!.locale,
    active: true,
    sessionId: '00000000-0000-4000-8000-00000000b15a',
  };
}

async function clientOf(manager: string | null): Promise<string> {
  const code = `HS${tag()}`;
  const [row] = (await db.execute(sql`
    INSERT INTO clients (id, client_code, name, phones, sales_manager_id)
    VALUES (gen_random_uuid(), ${code}, ${`Hisob send ${code}`}, '[]'::jsonb, ${manager}::uuid) RETURNING id`)) as unknown as {
    id: string;
  }[];
  made.clients.push(row!.id);
  return row!.id;
}

async function dealOf(client: string, owner: string, opts: { title?: string; quoted?: string; closed?: boolean } = {}): Promise<string> {
  const [row] = (await db.execute(sql`
    INSERT INTO deals (id, code, client_id, stage_id, owner_id, title, quoted_amount, quoted_currency, created_by)
    VALUES (gen_random_uuid(), ${`HSD-${tag()}`}, ${client}::uuid, ${opts.closed ? closedStage : stage}::uuid, ${owner}::uuid,
            ${opts.title ?? 'Hisob send deal'}, ${opts.quoted ?? null}, ${opts.quoted ? 'USD' : null}, ${owner}::uuid)
    RETURNING id`)) as unknown as { id: string }[];
  made.deals.push(row!.id);
  return row!.id;
}

/** A confirmed prixod with its lots — `lots` as [name, boxes, kg, m3]. */
async function prixodOf(
  client: string,
  opts: { warehouse?: string; deal?: string | null; stamped?: string | null; lots?: [string, number, string, string][] } = {},
): Promise<string> {
  const [row] = (await db.execute(sql`
    INSERT INTO receipts (id, number, warehouse_id, client_id, deal_id, sales_manager_id, status, confirmed_at, confirmed_by, created_by)
    VALUES (gen_random_uuid(), ${`HSR${tag()}`}, ${opts.warehouse ?? cnWarehouse}::uuid, ${client}::uuid, ${opts.deal ?? null}::uuid,
            ${opts.stamped ?? null}::uuid, 'confirmed', now(), ${people.logist}::uuid, ${people.logist}::uuid)
    RETURNING id`)) as unknown as { id: string }[];
  made.receipts.push(row!.id);
  const lots = opts.lots ?? [['Kurtka', 4, '120', '1.2']];
  let seq = 0;
  for (const [name, boxes, kg, m3] of lots) {
    seq += 1;
    await db.execute(sql`
      INSERT INTO receipt_lots (id, receipt_id, seq, letter, product_name_zh, product_name_ru, box_count, dims_mode, total_weight_kg, total_volume_m3)
      VALUES (gen_random_uuid(), ${row!.id}::uuid, ${seq}, ${String.fromCharCode(64 + seq)}, ${`货 ${name}`}, ${name}, ${boxes}, 'mixed', ${kg}, ${m3})`);
  }
  return row!.id;
}

/** What the page drew — the same readers, every deal usable (the office or the prixod's own seller). */
async function seenFor(receiptId: string): Promise<string> {
  const prixod = (await hisobPrixodFor(receiptId))!;
  const states = await calcStatesFor(db, [receiptId], await calcStateOptions());
  const own: HisobOwnDeal | null = hisobOwnIn(prixod.ownDeal, states.get(receiptId)!.state);
  const deals = own ? [] : await hisobDealsFor(receiptId, prixod.clientId!);
  return hisobDealsSeen(
    deals.map((d) => ({ id: d.id, state: d.state, createdAt: d.createdAt })),
    own,
  );
}

async function press(receiptId: string, over: Partial<HisobSendInput> = {}) {
  return sendToCalcAction({
    receiptId,
    noteId: crypto.randomUUID(),
    section: 'rastamojka',
    toCity: 'Toshkent',
    pick: { kind: 'new' },
    dealsSeen: await seenFor(receiptId),
    lines: [],
    note: '',
    qayt: null,
    ...over,
  });
}

const one = async <T,>(query: ReturnType<typeof sql>): Promise<T> => ((await db.execute(query)) as unknown as T[])[0]!;
const dealsOfClient = (client: string) =>
  db.execute(sql`SELECT id::text, owner_id::text FROM deals WHERE client_id = ${client}::uuid`) as unknown as Promise<
    { id: string; owner_id: string | null }[]
  >;
const requestsOn = (dealId: string) =>
  db.execute(sql`
    SELECT id::text, requested_by::text, section, from_city, to_city, weight_kg::text, volume_m3::text
      FROM calc_requests WHERE entity_type = 'deal' AND entity_id = ${dealId}::uuid`) as unknown as Promise<
    {
      id: string;
      requested_by: string;
      section: string;
      from_city: string | null;
      to_city: string | null;
      weight_kg: string | null;
      volume_m3: string | null;
    }[]
  >;
const dealOfReceipt = async (id: string) =>
  (await one<{ deal_id: string | null }>(sql`SELECT deal_id::text FROM receipts WHERE id = ${id}::uuid`)).deal_id;

beforeAll(async () => {
  people.seller = await person('Hisob seller', 'sales_manager');
  people.colleague = await person('Hisob colleague', 'sales_manager');
  people.logist = await person('Hisob logist', 'logist');
  people.ved = await person('Hisob VED', 'ved_manager');
  cnWarehouse = (await one<{ id: string }>(sql`SELECT id::text FROM warehouses WHERE active AND upper(country) = 'CN' ORDER BY code LIMIT 1`)).id;
  uzWarehouse = (await one<{ id: string }>(sql`SELECT id::text FROM warehouses WHERE active AND upper(country) = 'UZ' ORDER BY code LIMIT 1`)).id;
  stage = (await one<{ id: string }>(sql`SELECT id::text FROM deal_stages WHERE active AND kind = 'open' ORDER BY sort_order LIMIT 1`)).id;
  closedStage = (await one<{ id: string }>(sql`SELECT id::text FROM deal_stages WHERE kind = 'won' ORDER BY sort_order LIMIT 1`)).id;
});

afterAll(async () => {
  session.user = null;
  const ids = (list: string[]) => sql.join(list.map((id) => sql`${id}::uuid`), sql`, `);
  if (made.clients.length) {
    const minted = (await db.execute(sql`SELECT id::text FROM deals WHERE client_id IN (${ids(made.clients)})`)) as unknown as { id: string }[];
    for (const d of minted) if (!made.deals.includes(d.id)) made.deals.push(d.id);
  }
  if (made.deals.length) {
    const requests = (await db.execute(sql`
      SELECT id::text, task_id::text FROM calc_requests WHERE entity_type = 'deal' AND entity_id IN (${ids(made.deals)})`)) as unknown as {
      id: string;
      task_id: string | null;
    }[];
    if (requests.length) {
      const rids = requests.map((r) => r.id);
      await db.execute(sql`UPDATE receipts SET calc_request_id = NULL WHERE calc_request_id IN (${ids(rids)})`);
      await db.execute(sql`DELETE FROM calc_request_items WHERE request_id IN (${ids(rids)})`);
      await db.execute(sql`UPDATE calc_requests SET supersedes_request_id = NULL WHERE id IN (${ids(rids)})`);
      await db.execute(sql`DELETE FROM calc_requests WHERE id IN (${ids(rids)})`);
      const tasks = requests.map((r) => r.task_id).filter((t): t is string => Boolean(t));
      if (tasks.length) {
        await db.execute(sql`DELETE FROM events WHERE entity_id IN (${ids(tasks)})`);
        await db.execute(sql`DELETE FROM tasks WHERE id IN (${ids(tasks)})`);
      }
    }
  }
  if (made.leads.length) {
    await db.execute(sql`DELETE FROM calc_requests WHERE entity_type = 'lead' AND entity_id IN (${ids(made.leads)})`);
    await db.execute(sql`DELETE FROM events WHERE entity_id IN (${ids(made.leads)})`);
    await db.execute(sql`DELETE FROM leads WHERE id IN (${ids(made.leads)})`);
  }
  if (made.receipts.length) {
    await db.execute(sql`UPDATE receipts SET deal_id = NULL, calc_request_id = NULL WHERE id IN (${ids(made.receipts)})`);
    await db.execute(sql`DELETE FROM receipt_lots WHERE receipt_id IN (${ids(made.receipts)})`);
    await db.execute(sql`DELETE FROM events WHERE entity_id IN (${ids(made.receipts)})`);
    await db.execute(sql`DELETE FROM receipts WHERE id IN (${ids(made.receipts)})`);
  }
  if (made.deals.length) {
    await db.execute(sql`DELETE FROM crm_activities WHERE entity_type = 'deal' AND entity_id IN (${ids(made.deals)})`);
    await db.execute(sql`DELETE FROM events WHERE entity_id IN (${ids(made.deals)})`);
    await db.execute(sql`DELETE FROM deals WHERE id IN (${ids(made.deals)})`);
  }
  if (made.clients.length) await db.execute(sql`UPDATE clients SET active = false WHERE id IN (${ids(made.clients)})`);
  const all = Object.values(people);
  await db.execute(sql`DELETE FROM notifications WHERE user_id IN (${ids(all)})`);
  await db.execute(sql`DELETE FROM user_roles WHERE user_id IN (${ids(all)})`);
  // Audited people are deactivated, never deleted (audit_log FK).
  await db.execute(sql`UPDATE users SET active = false WHERE id IN (${ids(all)})`);
  await pgClient.end();
});

describe('who the deal is born for (§J9, DOOR-2)', () => {
  it('the logist presses on a seller’s deal-less prixod: the deal is the SELLER’s, the request the logist’s, the prixod on it', async () => {
    await signIn(people.logist);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client, { stamped: people.seller });
    const res = await press(prixod);
    expect(res).toMatchObject({ ok: true });
    const deals = await dealsOfClient(client);
    expect(deals).toHaveLength(1);
    expect(deals[0]!.owner_id).toBe(people.seller);
    expect(await dealOfReceipt(prixod)).toBe(deals[0]!.id);
    const requests = await requestsOn(deals[0]!.id);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.requested_by).toBe(people.logist);
    // The prixod it was sent from — the seal's link back.
    const sent = await one<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM calc_request_receipts WHERE request_id = ${requests[0]!.id}::uuid AND receipt_id = ${prixod}::uuid`);
    expect(sent.n).toBe(1);
    // The prixod's own History line.
    const audit = await one<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM audit_log WHERE entity_type = 'receipt' AND entity_id = ${prixod}::uuid AND after ? 'calcSent'`);
    expect(audit.n).toBe(1);
  });

  it('a seller presses on his own client’s prixod: the deal is his', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client);
    const res = await press(prixod);
    expect(res).toMatchObject({ ok: true });
    const deals = await dealsOfClient(client);
    expect(deals.map((d) => d.owner_id)).toEqual([people.seller]);
    expect((await requestsOn(deals[0]!.id))[0]!.requested_by).toBe(people.seller);
  });

  it('a retry of the SAME press answers «yuborildi», and nothing is written twice', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client);
    const noteId = crypto.randomUUID();
    const first = await press(prixod, { noteId });
    expect(first.ok).toBe(true);
    const again = await press(prixod, { noteId });
    expect(again).toMatchObject({ ok: true, existing: true });
    const deals = await dealsOfClient(client);
    expect(deals).toHaveLength(1);
    expect(await requestsOn(deals[0]!.id)).toHaveLength(1);
  });

  it('two DIFFERENT forms pressed in the same instant on one prixod: ONE job, the other refused already_in_calc', async () => {
    // The seller from the morning message and the logist from the office list: two note ids,
    // so the note-keyed retry cannot join them — the prixod's own lock must (the as-built review).
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const own = await dealOf(client, people.seller, { quoted: '900' });
    const prixod = await prixodOf(client, { deal: own });
    const seen = await seenFor(prixod);
    const [a, b] = await Promise.all([
      press(prixod, { pick: { kind: 'own' }, dealsSeen: seen }),
      press(prixod, { pick: { kind: 'own' }, dealsSeen: seen }),
    ]);
    const outcomes = [a, b].map((r) => (r.ok ? 'ok' : r.error)).sort();
    expect(outcomes, JSON.stringify([a, b])).toEqual(['already_in_calc', 'ok']);
    expect(await requestsOn(own)).toHaveLength(1);
  });

  it('two concurrent presses of one form: one deal, one request, the prixod on that deal', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client);
    const noteId = crypto.randomUUID();
    const seen = await seenFor(prixod);
    const input = { noteId, dealsSeen: seen };
    const [a, b] = await Promise.all([press(prixod, input), press(prixod, input)]);
    expect(a.ok, JSON.stringify(a)).toBe(true);
    expect(b.ok, JSON.stringify(b)).toBe(true);
    const deals = await dealsOfClient(client);
    expect(deals).toHaveLength(1);
    expect(await requestsOn(deals[0]!.id)).toHaveLength(1);
    expect(await dealOfReceipt(prixod)).toBe(deals[0]!.id);
  });

  // The review of the fixes: a lock keyed on the PRIXOD, taken only inside the
  // job's transaction, left three races open. Each is pressed for real, three
  // rounds, and what must hold is asserted every round whichever press wins.
  const openJobsOfClient = async (client: string) =>
    (await db.execute(sql`
      SELECT q.entity_id::text AS deal_id FROM calc_requests q JOIN deals d ON d.id = q.entity_id
       WHERE q.entity_type = 'deal' AND d.client_id = ${client}::uuid AND q.completed_at IS NULL`)) as unknown as { deal_id: string }[];
  const namedBy = async (receiptId: string) =>
    (await db.execute(sql`
      SELECT q.entity_id::text AS deal_id FROM calc_request_receipts x JOIN calc_requests q ON q.id = x.request_id
       WHERE x.receipt_id = ${receiptId}::uuid AND q.completed_at IS NULL`)) as unknown as { deal_id: string }[];

  it('one prixod, two forms picking two DIFFERENT deals at once: one job, on the deal the prixod stands on', async () => {
    await signIn(people.logist);
    for (let round = 0; round < 3; round += 1) {
      const client = await clientOf(people.seller);
      const x = await dealOf(client, people.seller, { quoted: '700' });
      const y = await dealOf(client, people.seller, { quoted: '800' });
      const prixod = await prixodOf(client, { stamped: people.seller });
      const seen = await seenFor(prixod);
      const [a, b] = await Promise.all([
        press(prixod, { pick: { kind: 'deal', id: x }, dealsSeen: seen }),
        press(prixod, { pick: { kind: 'deal', id: y }, dealsSeen: seen }),
      ]);
      const said = JSON.stringify([a, b]);
      expect([a, b].filter((r) => r.ok), said).toHaveLength(1);
      const jobs = await openJobsOfClient(client);
      expect(jobs, said).toHaveLength(1);
      // The cargo stands on the job's deal, and the job names it.
      expect(await dealOfReceipt(prixod), said).toBe(jobs[0]!.deal_id);
      expect(await namedBy(prixod), said).toEqual([{ deal_id: jobs[0]!.deal_id }]);
    }
  });

  it('two prixods of one client sent onto ONE deal at once: one job on it, never two', async () => {
    await signIn(people.logist);
    for (let round = 0; round < 3; round += 1) {
      const client = await clientOf(people.seller);
      const shell = await dealOf(client, people.seller);
      const first = await prixodOf(client, { stamped: people.seller });
      const second = await prixodOf(client, { stamped: people.seller });
      const [seenFirst, seenSecond] = await Promise.all([seenFor(first), seenFor(second)]);
      const [a, b] = await Promise.all([
        press(first, { pick: { kind: 'deal', id: shell }, dealsSeen: seenFirst }),
        press(second, { pick: { kind: 'deal', id: shell }, dealsSeen: seenSecond }),
      ]);
      const said = JSON.stringify([a, b]);
      expect([a, b].filter((r) => r.ok), said).toHaveLength(1);
      expect(await requestsOn(shell), said).toHaveLength(1);
    }
  });

  it('two deal-less prixods of one client, both «new» at once: one job for the client (J0.6), the other told calc_elsewhere', async () => {
    await signIn(people.logist);
    for (let round = 0; round < 3; round += 1) {
      const client = await clientOf(people.seller);
      const first = await prixodOf(client, { stamped: people.seller });
      const second = await prixodOf(client, { stamped: people.seller });
      const [seenFirst, seenSecond] = await Promise.all([seenFor(first), seenFor(second)]);
      const [a, b] = await Promise.all([
        press(first, { pick: { kind: 'new' }, dealsSeen: seenFirst }),
        press(second, { pick: { kind: 'new' }, dealsSeen: seenSecond }),
      ]);
      const said = JSON.stringify([a, b]);
      expect([a, b].map((r) => (r.ok ? 'ok' : r.error)).sort(), said).toEqual(['calc_elsewhere', 'ok']);
      expect(await openJobsOfClient(client), said).toHaveLength(1);
    }
  });
});

describe('the press’s two writes, each under the client lock (the review of the fixes)', () => {
  const ctx = () => ({ actorId: people.logist, ip: null, userAgent: 'hisob-send.integration' });
  const openJobOn = async (dealId: string, naming?: string) => {
    const [row] = (await db.execute(sql`
      INSERT INTO calc_requests (id, entity_type, entity_id, requested_by, item_count, section, source, due_at)
      VALUES (gen_random_uuid(), 'deal', ${dealId}::uuid, ${people.logist}::uuid, 0, 'rastamojka', 'card', now() + interval '1 hour')
      RETURNING id::text`)) as unknown as { id: string }[];
    if (naming) {
      await db.execute(sql`
        INSERT INTO calc_request_receipts (request_id, receipt_id, sent_by) VALUES (${row!.id}::uuid, ${naming}::uuid, ${people.logist}::uuid)`);
    }
    return row!.id;
  };
  const refusalOf = async (work: Promise<unknown>) => {
    try {
      await work;
      return 'ok';
    } catch (err) {
      if (err instanceof DealError || err instanceof CalcError) return err.code;
      throw err;
    }
  };

  it('the move holds only from where the press read the prixod, and never takes it off another deal’s job that names it', async () => {
    const client = await clientOf(people.seller);
    const x = await dealOf(client, people.seller, { quoted: '700' });
    const y = await dealOf(client, people.seller, { quoted: '800' });
    const prixod = await prixodOf(client);
    // A colleague's press put it on X after this press read it deal-less.
    await db.execute(sql`UPDATE receipts SET deal_id = ${x}::uuid WHERE id = ${prixod}::uuid`);
    expect(await refusalOf(linkReceipt(prixod, y, ctx(), null, { hisob: { clientId: client, expectDealId: null } }))).toBe(
      'deal_changed',
    );
    expect(await dealOfReceipt(prixod)).toBe(x);
    // ...and opened its job there, naming the prixod: read fresh, the move is still refused.
    await openJobOn(x, prixod);
    expect(await refusalOf(linkReceipt(prixod, y, ctx(), null, { hisob: { clientId: client, expectDealId: x } }))).toBe(
      'already_in_calc',
    );
    expect(await dealOfReceipt(prixod)).toBe(x);
    // Back onto the job's OWN deal is no move off it.
    await db.execute(sql`UPDATE receipts SET deal_id = NULL WHERE id = ${prixod}::uuid`);
    expect(await refusalOf(linkReceipt(prixod, x, ctx(), null, { hisob: { clientId: client, expectDealId: null } }))).toBe('ok');
    expect(await dealOfReceipt(prixod)).toBe(x);
  });

  it('the job opens only where the prixod stands, on a deal with no open job, and only if the press’s sentence still holds', async () => {
    const client = await clientOf(people.seller);
    const x = await dealOf(client, people.seller, { quoted: '700' });
    const y = await dealOf(client, people.seller, { quoted: '800' });
    const prixod = await prixodOf(client, { deal: x });
    const open = (entityId: string, recheck?: () => Promise<string | null>) =>
      openCalcRequest(
        {
          entityType: 'deal',
          entityId,
          section: 'rastamojka',
          items: [],
          source: 'card',
          intakeDoor: null,
          sentFromReceiptId: prixod,
          ...(recheck ? { sentFromRecheck: recheck } : {}),
        },
        ctx(),
      );
    expect(await refusalOf(open(y))).toBe('deal_changed');
    expect(await refusalOf(open(x, async () => 'calc_elsewhere'))).toBe('calc_elsewhere');
    expect(await requestsOn(x)).toEqual([]);
    expect(await requestsOn(y)).toEqual([]);
    await openJobOn(x);
    expect(await refusalOf(open(x))).toBe('already_in_calc');
    expect(await requestsOn(x)).toHaveLength(1);
  });
});

describe('the deal a new job may and may not go on (§J9)', () => {
  it('a deal whose calculation is running is never used for a new job — it is offered to attach to only', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const busy = await dealOf(client, people.seller, { quoted: '500' });
    // An open request on it: «⏳».
    await db.execute(sql`
      INSERT INTO calc_requests (id, entity_type, entity_id, requested_by, item_count, section, source, due_at)
      VALUES (gen_random_uuid(), 'deal', ${busy}::uuid, ${people.seller}::uuid, 0, 'rastamojka', 'card', now() + interval '1 hour')`);
    const prixod = await prixodOf(client);
    expect(await press(prixod, { pick: { kind: 'deal', id: busy } })).toEqual({ error: 'deal_has_calc' });
    expect(await dealOfReceipt(prixod)).toBeNull();
    // «🔗 Faqat biriktirish»: onto it, and no second job.
    const linked = await press(prixod, { pick: { kind: 'link', id: busy } });
    expect(linked).toMatchObject({ ok: true, linked: true });
    expect(await dealOfReceipt(prixod)).toBe(busy);
    expect(await requestsOn(busy)).toHaveLength(1);
  });

  it('a deal whose price came out of a calculation («Готово» answer standing) is never used for a new job either', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const done = await dealOf(client, people.seller);
    await db.execute(sql`
      INSERT INTO calc_requests (id, entity_type, entity_id, requested_by, item_count, section, source, due_at,
                                 completed_at, completed_by, completed_via, answer_amount)
      VALUES (gen_random_uuid(), 'deal', ${done}::uuid, ${people.seller}::uuid, 0, 'rastamojka', 'card', now(),
              now(), ${people.seller}::uuid, 'task', 640)`);
    const prixod = await prixodOf(client);
    expect(await press(prixod, { pick: { kind: 'deal', id: done } })).toEqual({ error: 'deal_has_calc' });
    expect(await dealOfReceipt(prixod)).toBeNull();
    expect(await requestsOn(done)).toHaveLength(1);
  });

  it('a calculation already on an open LEAD about the client: no second job — calc_elsewhere, nothing minted (J0.6)', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const leadStage = (await one<{ id: string }>(sql`SELECT id::text FROM lead_stages WHERE kind = 'open' ORDER BY sort_order LIMIT 1`)).id;
    const lead = (
      await one<{ id: string }>(sql`
        INSERT INTO leads (id, name, stage_id, owner_id, client_id, created_by)
        VALUES (gen_random_uuid(), ${`Hisob lead ${tag()}`}, ${leadStage}::uuid, ${people.seller}::uuid, ${client}::uuid, ${people.seller}::uuid)
        RETURNING id::text AS id`)
    ).id;
    made.leads.push(lead);
    await db.execute(sql`
      INSERT INTO calc_requests (id, entity_type, entity_id, requested_by, item_count, section, source, due_at)
      VALUES (gen_random_uuid(), 'lead', ${lead}::uuid, ${people.seller}::uuid, 0, 'rastamojka', 'card', now() + interval '1 hour')`);
    const prixod = await prixodOf(client);
    expect(await press(prixod)).toEqual({ error: 'calc_elsewhere' });
    expect(await dealsOfClient(client)).toHaveLength(0);
    expect(await dealOfReceipt(prixod)).toBeNull();
  });

  it('a calculation already on ANOTHER open deal of the client: «Yangi bitim» is no longer offered — only attach to it', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const shell = await dealOf(client, people.seller, { title: 'Shell' });
    const holder = await dealOf(client, people.seller);
    await db.execute(sql`
      INSERT INTO calc_requests (id, entity_type, entity_id, requested_by, item_count, section, source, due_at,
                                 completed_at, completed_by, completed_via, answer_amount)
      VALUES (gen_random_uuid(), 'deal', ${holder}::uuid, ${people.seller}::uuid, 0, 'rastamojka', 'card', now(),
              now(), ${people.seller}::uuid, 'task', 640)`);
    const prixod = await prixodOf(client);
    // Neither a new deal nor the untouched shell: the page drew attach-only.
    expect(await press(prixod, { pick: { kind: 'new' } })).toEqual({ error: 'deal_changed' });
    expect(await press(prixod, { pick: { kind: 'deal', id: shell } })).toEqual({ error: 'deal_changed' });
    expect(await requestsOn(shell)).toHaveLength(0);
    const linked = await press(prixod, { pick: { kind: 'link', id: holder } });
    expect(linked).toMatchObject({ ok: true, linked: true });
    expect(await dealOfReceipt(prixod)).toBe(holder);
    expect(await requestsOn(holder)).toHaveLength(1);
  });

  it('already_in_calc: the prixod’s own deal is being calculated', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client);
    expect((await press(prixod)).ok).toBe(true);
    // Sent once: its own deal now holds the open job — a second send is refused, in words.
    expect(await press(prixod, { pick: { kind: 'own' } })).toEqual({ error: 'already_in_calc' });
  });

  it('already_in_calc: an open request NAMES this prixod although it stands on no deal now', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client);
    expect((await press(prixod)).ok).toBe(true);
    await db.execute(sql`UPDATE receipts SET deal_id = NULL WHERE id = ${prixod}::uuid`);
    expect(await press(prixod)).toEqual({ error: 'already_in_calc' });
  });

  it('the client’s empty shell is THE deal: taken, and no second deal minted beside it', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const shell = await dealOf(client, people.seller, { title: 'Shell' });
    const prixod = await prixodOf(client);
    // «Yangi bitim» beside an untouched shell is not offered — and not obeyed.
    expect(await press(prixod, { pick: { kind: 'new' } })).toEqual({ error: 'deal_changed' });
    const res = await press(prixod, { pick: { kind: 'deal', id: shell } });
    expect(res).toMatchObject({ ok: true });
    expect((await dealsOfClient(client)).map((d) => d.id)).toEqual([shell]);
    expect(await dealOfReceipt(prixod)).toBe(shell);
    expect(await requestsOn(shell)).toHaveLength(1);
  });

  it('a shell BESIDE a real deal: «Yangi bitim» is still refused — the shell is the deal to use, never a second empty one', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const real = await dealOf(client, people.seller, { quoted: '700' });
    const shell = await dealOf(client, people.seller, { title: 'Shell' });
    const prixod = await prixodOf(client);
    expect(await press(prixod, { pick: { kind: 'new' } })).toEqual({ error: 'deal_changed' });
    expect((await dealsOfClient(client)).map((d) => d.id).sort()).toEqual([real, shell].sort());
    // …the real one (no calculation of its own) may be chosen.
    expect((await press(prixod, { pick: { kind: 'deal', id: real } })).ok).toBe(true);
    expect(await dealOfReceipt(prixod)).toBe(real);
  });

  it('a list that changed since the page drew it is deal_changed', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client);
    const seen = await seenFor(prixod);
    await dealOf(client, people.seller, { quoted: '900' });
    expect(await press(prixod, { dealsSeen: seen })).toEqual({ error: 'deal_changed' });
    expect(await dealOfReceipt(prixod)).toBeNull();
  });

  it('the prixod’s own deal, closed: deal_not_open', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const won = await dealOf(client, people.seller, { closed: true });
    const prixod = await prixodOf(client, { deal: won });
    expect(await press(prixod, { pick: { kind: 'own' } })).toEqual({ error: 'deal_not_open' });
  });
});

describe('the doors that refuse (§J9)', () => {
  it('the VED is refused — he receives this job, he does not open deals', async () => {
    await signIn(people.ved);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client);
    expect(await press(prixod)).toEqual({ error: 'forbidden' });
    expect(await dealsOfClient(client)).toHaveLength(0);
  });

  it('a colleague’s prixod is not his to send', async () => {
    await signIn(people.colleague);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client, { stamped: people.seller });
    expect(await press(prixod)).toEqual({ error: 'not_your_cargo' });
    expect(await dealsOfClient(client)).toHaveLength(0);
  });

  it('a prixod received in Uzbekistan refuses yo‘lkira and podklyuch; rastamojka goes', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client, { warehouse: uzWarehouse });
    expect(await press(prixod, { section: 'yolkira' })).toEqual({ error: 'section_not_for_uz' });
    expect(await press(prixod, { section: 'podklyuch' })).toEqual({ error: 'section_not_for_uz' });
    expect(await dealsOfClient(client)).toHaveLength(0);
    expect((await press(prixod, { section: 'rastamojka' })).ok).toBe(true);
  });
});

describe('the goods the VED is handed (§J9 «Items»)', () => {
  it('a standing tarkib gives its lines with pieces and code; a plain lot its stored name; the route and totals from the prixod', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client, {
      lots: [
        ['Klaviatura', 10, '200', '2'],
        [`Shim ${SUFFIX}`, 5, '50.5', '0.5'],
      ],
    });
    const goodsBefore = await calcSendGoodsFor(prixod);
    const composed = goodsBefore.lots[0]!.lotId;
    await db.execute(sql`
      INSERT INTO lot_compositions (lot_id, seen_box_count, saved_by) VALUES (${composed}::uuid, 10, ${people.seller}::uuid)`);
    await db.execute(sql`
      INSERT INTO lot_composition_lines (lot_id, seq, name, pieces, weight_kg, volume_m3, tnved_code) VALUES
        (${composed}::uuid, 1, 'Sichqoncha', 50, 80, 0.8, '8471607000'),
        (${composed}::uuid, 2, 'Klaviatura', NULL, 120, 1.2, '8471607001')`);
    const goods = await calcSendGoodsFor(prixod);
    const keys = goods.lots.flatMap((l) => l.lines.map((line) => line.key));
    const res = await press(prixod, {
      section: 'podklyuch',
      toCity: 'Andijon',
      lines: [{ key: keys[1]!, pieces: 20, nettoKg: 100 }],
    });
    expect(res).toMatchObject({ ok: true });
    const deal = (await dealsOfClient(client))[0]!.id;
    const [request] = await requestsOn(deal);
    expect(request!.section).toBe('podklyuch');
    expect(request!.to_city).toBe('Andijon');
    expect(request!.from_city).toBeTruthy();
    // BRUTTO Σ of the lots — never a line's.
    expect(Number(request!.weight_kg)).toBe(250.5);
    expect(Number(request!.volume_m3)).toBe(2.5);
    const items = (await db.execute(sql`
      SELECT seq, name, quantity::text, weight_kg::text, tnved_code FROM calc_request_items
       WHERE request_id = ${request!.id}::uuid ORDER BY seq`)) as unknown as {
      seq: number;
      name: string;
      quantity: string | null;
      weight_kg: string | null;
      tnved_code: string | null;
    }[];
    expect(items.map((i) => [i.name, i.quantity === null ? null : Number(i.quantity), i.weight_kg === null ? null : Number(i.weight_kg), i.tnved_code])).toEqual([
      ['Sichqoncha', 50, null, '8471607000'],
      // The person's dona and netto win on the line he typed.
      ['Klaviatura', 20, 100, '8471607001'],
      // A lot with no tarkib: ONE row under its stored identity name.
      [`Shim ${SUFFIX}`, null, null, null],
    ]);
  });

  it('a one-lot prixod: the line weight stays EMPTY — the lot’s kg is brutto (lineWeightsStated)', async () => {
    await signIn(people.seller);
    const client = await clientOf(people.seller);
    const prixod = await prixodOf(client, { lots: [['Kurtka', 4, '120', '1.2']] });
    expect((await press(prixod, { section: 'rastamojka' })).ok).toBe(true);
    const deal = (await dealsOfClient(client))[0]!.id;
    const [request] = await requestsOn(deal);
    expect(Number(request!.weight_kg)).toBe(120);
    expect(request!.to_city).toBeNull();
    const items = (await db.execute(sql`
      SELECT name, weight_kg::text FROM calc_request_items WHERE request_id = ${request!.id}::uuid`)) as unknown as {
      name: string;
      weight_kg: string | null;
    }[];
    expect(items).toEqual([{ name: 'Kurtka', weight_kg: null }]);
  });
});
