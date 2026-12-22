import postgres from 'postgres';
import { hashPassword } from '@/modules/platform/auth/password';

/**
 * What «m9zzz-yuk-berish» mints and gives back, in one place so the mint and
 * the cleanup cannot disagree about which rows are the spec's.
 *
 *  - a TAS1 KEEPER of the spec's own — `YB keeper <marker>`, `warehouse_operator`
 *    scoped to TAS1 — DEACTIVATED by the cleanup, never deleted (audit_log
 *    FK). Not a demo-seed account: a seeded keeper at TAS1 would join every
 *    TAS1 recipient list and home flow for every later spec (#183);
 *  - ONE person with TWO codes: the same name and the same phone, no person
 *    record — how his book holds most of them;
 *  - truck A, arrived, with a plate: 30 cartons under the first code, and 12
 *    and 4 (lot B, which the spec never hands out) under the second;
 *  - truck B, on the road to TAS1 for six days: 8 cartons of the first code
 *    that nobody has accepted;
 *  - a $77.77 debt on the first code and no price on anything — both bans of
 *    before 2026-12-22 would have stood here.
 */

export const PASSWORD = 'yukberish1234';

export function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required to mint and clean this spec');
  return postgres(url, { max: 1, onnotice: () => {} });
}

export interface Run {
  digits: string;
  keeperPhone: string;
  keeperName: string;
  personName: string;
  personPhone: string;
  first: string;
  second: string;
  truckA: { code: string; plate: string };
  truckB: { code: string; plate: string };
}

export function runOf(digits: string): Run {
  return {
    digits,
    keeperPhone: `+998917${digits}`,
    keeperName: `YB keeper ${digits}`,
    personName: `Yukchi ${digits}`,
    personPhone: `+998937${digits}`,
    first: `YB${digits}`,
    second: `YC${digits}`,
    truckA: { code: `YBA-${digits}`, plate: `01A${digits.slice(0, 3)}YB` },
    truckB: { code: `YBB-${digits}`, plate: `85B${digits.slice(0, 3)}YC` },
  };
}

export function newRun(): Run {
  return runOf(String(Date.now()).slice(-6));
}

export async function mint(sql: postgres.Sql, run: Run): Promise<void> {
  const passwordHash = await hashPassword(PASSWORD);
  await sql.begin(async (tx) => {
    const [owner] = await tx<{ id: string }[]>`SELECT id FROM users WHERE phone = '+998900000001'`;
    const [tas] = await tx<{ id: string }[]>`SELECT id FROM warehouses WHERE code = 'TAS1'`;
    const [ka] = await tx<{ id: string }[]>`SELECT id FROM warehouses WHERE code = 'KA'`;
    const [role] = await tx<{ id: string }[]>`SELECT id FROM roles WHERE code = 'warehouse_operator'`;
    if (!owner || !tas || !ka || !role) throw new Error('the demo has no owner, TAS1, KA or warehouse_operator');
    const [keeper] = await tx<{ id: string }[]>`
      INSERT INTO users (id, phone, full_name, password_hash, locale, active)
      VALUES (gen_random_uuid(), ${run.keeperPhone}, ${run.keeperName}, ${passwordHash}, 'uz', true)
      RETURNING id`;
    await tx`INSERT INTO user_roles (user_id, role_id) VALUES (${keeper!.id}, ${role.id})`;
    await tx`INSERT INTO user_warehouses (user_id, warehouse_id) VALUES (${keeper!.id}, ${tas.id})`;

    const truck = async (t: { code: string; plate: string }, arrived: boolean) => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO batches (id, code, origin_warehouse_id, dest_warehouse_id, type, status, vehicle_plate, departed_at, arrived_at, created_by)
        VALUES (gen_random_uuid(), ${t.code}, ${ka.id}, ${tas.id}, 'export', ${arrived ? 'arrived' : 'in_transit'}, ${t.plate},
                now() - interval '6 days', ${arrived ? sql`now() - interval '1 day'` : null}, ${owner.id})
        RETURNING id`;
      return row!.id;
    };
    const a = await truck(run.truckA, true);
    const b = await truck(run.truckB, false);
    const client = async (code: string) => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO clients (id, client_code, name, phones)
        VALUES (gen_random_uuid(), ${code}, ${run.personName}, ${tx.json([run.personPhone])}) RETURNING id`;
      return row!.id;
    };
    const first = await client(run.first);
    const second = await client(run.second);

    const cargo = async (clientId: string, code: string, n: number, batchId: string, landed: boolean, nameRu: string, letter = 'A') => {
      const [receipt] = await tx<{ id: string }[]>`
        INSERT INTO receipts (id, number, warehouse_id, client_id, status, confirmed_at, confirmed_by, source_note, created_by, created_at)
        VALUES (gen_random_uuid(), ${code}, ${ka.id}, ${clientId}, 'confirmed', now() - interval '9 days', ${owner.id},
                ${`yuk berish e2e ${run.digits}`}, ${owner.id}, now() - interval '9 days')
        RETURNING id`;
      const [lot] = await tx<{ id: string }[]>`
        INSERT INTO receipt_lots (id, receipt_id, seq, letter, cycle_no, product_name_zh, product_name_ru, box_count, dims_mode,
                                  total_weight_kg, total_volume_m3)
        VALUES (gen_random_uuid(), ${receipt!.id}, 1, ${letter}, 1, '发货', ${nameRu}, ${n}, 'mixed', ${n * 5}, ${n * 0.1})
        RETURNING id`;
      await tx`
        INSERT INTO boxes (id, lot_id, short_code, seq_in_lot, status, current_warehouse_id, current_batch_id)
        SELECT gen_random_uuid(), ${lot!.id}, ${code} || '-' || g, g, ${landed ? 'ready_for_pickup' : 'in_transit'},
               ${landed ? tas.id : null}::uuid, ${landed ? null : batchId}::uuid
          FROM generate_series(1, ${n}::int) g`;
      await tx`
        INSERT INTO box_movements (box_id, to_warehouse_id, to_status, cause, ref_type, ref_id, created_at)
        SELECT id, ${ka.id}, 'in_stock', 'receipt', 'receipt', ${receipt!.id}, now() - interval '9 days' FROM boxes WHERE lot_id = ${lot!.id}`;
      await tx`
        INSERT INTO box_movements (box_id, from_warehouse_id, to_warehouse_id, from_status, to_status, cause, ref_type, ref_id, created_at)
        SELECT id, ${ka.id}, ${tas.id}, 'loading', 'in_transit', 'batch_departed', 'batch', ${batchId}, now() - interval '6 days'
          FROM boxes WHERE lot_id = ${lot!.id}`;
      if (landed) {
        await tx`
          INSERT INTO box_movements (box_id, to_warehouse_id, from_status, to_status, cause, ref_type, ref_id, created_at)
          SELECT id, ${tas.id}, 'in_transit', 'ready_for_pickup', 'unload_scan', 'batch', ${batchId}, now() - interval '1 day'
            FROM boxes WHERE lot_id = ${lot!.id}`;
      }
    };
    await cargo(first, `${run.first}-1`, 30, a, true, 'O‘yinchoq');
    await cargo(second, `${run.second}-1`, 12, a, true, 'Poyabzal');
    await cargo(second, `${run.second}-2`, 4, a, true, 'Shlyapa', 'B');
    await cargo(first, `${run.first}-2`, 8, b, false, 'Sumka');
    await tx`
      INSERT INTO client_transactions (id, client_id, type, amount, currency, rate_to_usd, amount_usd, tx_date, note, created_by)
      VALUES (gen_random_uuid(), ${first}, 'charge', 77.77, 'USD', 1, 77.77, current_date, ${`yuk berish e2e ${run.digits}`}, ${owner.id})`;
  });
}

/** THIS run, read back from the database: a failed test costs the worker its variables (#523). */
export async function currentRun(sql: postgres.Sql): Promise<Run> {
  const [row] = await sql<{ full_name: string }[]>`
    SELECT full_name FROM users WHERE full_name LIKE 'YB keeper %' AND active ORDER BY created_at DESC LIMIT 1`;
  if (!row) throw new Error('step 1 minted no keeper');
  return runOf(row.full_name.replace('YB keeper ', ''));
}

/** A colleague hands `n` cartons of a code's landed lot out behind the open screen's back. */
export async function colleagueTakes(sql: postgres.Sql, code: string, n: number): Promise<void> {
  await sql.begin(async (tx) => {
    const [where] = await tx<{ client_id: string; warehouse_id: string; user_id: string }[]>`
      SELECT c.id AS client_id, w.id AS warehouse_id, u.id AS user_id
        FROM clients c, warehouses w, users u
       WHERE c.client_code = ${code} AND w.code = 'TAS1' AND u.phone = '+998900000002'`;
    const [handover] = await tx<{ id: string }[]>`
      INSERT INTO handovers (id, client_id, warehouse_id, kind, person_name, person_phone, created_by)
      VALUES (gen_random_uuid(), ${where!.client_id}, ${where!.warehouse_id}, 'issued_to_client', 'Hamkasb mijozi', '', ${where!.user_id})
      RETURNING id`;
    const taken = await tx<{ id: string }[]>`
      UPDATE boxes SET status = 'issued' WHERE id IN (
        SELECT b.id FROM boxes b JOIN receipt_lots l ON l.id = b.lot_id JOIN receipts r ON r.id = l.receipt_id
         WHERE r.client_id = ${where!.client_id} AND b.status = 'ready_for_pickup' ORDER BY b.seq_in_lot DESC LIMIT ${n})
      RETURNING id`;
    for (const box of taken) {
      await tx`
        INSERT INTO box_movements (box_id, from_warehouse_id, to_warehouse_id, from_status, to_status, cause, ref_type, ref_id)
        VALUES (${box.id}, ${where!.warehouse_id}, ${where!.warehouse_id}, 'ready_for_pickup', 'issued', 'issued', 'handover', ${handover!.id})`;
    }
  });
}

/** Cartons of a code that are out, and the handovers they went under. */
export async function handedOf(sql: postgres.Sql, code: string): Promise<{ out: number; handovers: number }> {
  const [row] = await sql<{ out: number; handovers: number }[]>`
    SELECT (SELECT count(*)::int FROM boxes b JOIN receipt_lots l ON l.id = b.lot_id JOIN receipts r ON r.id = l.receipt_id
             WHERE r.client_id = c.id AND b.status = 'issued') AS out,
           (SELECT count(*)::int FROM handovers h WHERE h.client_id = c.id) AS handovers
      FROM clients c WHERE c.client_code = ${code}`;
  return row!;
}

/**
 * Every run this spec ever made, this one included — a run that died before
 * its cleanup must not stack up (#523). History stays (handovers, movements);
 * what must not stay is cargo on a shelf, a truck on the road, a live debt, a
 * keeper who can sign in, and the messages about them.
 */
export async function cleanupAll(sql: postgres.Sql): Promise<{ standing: number; trucks: number; keepers: number }> {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM notifications WHERE payload->>'text' ~ 'YB[AB]?-?[0-9]{6}|YC[0-9]{6}'`;
    await tx`
      UPDATE client_transactions SET voided_at = now(), voided_by = created_by, void_reason = 'e2e cleanup'
       WHERE note LIKE 'yuk berish e2e %' AND voided_at IS NULL`;
    await tx`
      UPDATE boxes SET status = 'void', current_batch_id = NULL, status_reason = 'e2e cleanup'
       WHERE status IN ('in_stock', 'ready_for_pickup', 'in_transit')
         AND lot_id IN (SELECT l.id FROM receipt_lots l JOIN receipts r ON r.id = l.receipt_id WHERE r.source_note LIKE 'yuk berish e2e %')`;
    await tx`UPDATE batches SET status = 'closed', closed_at = now() WHERE code ~ '^YB[AB]-[0-9]{6}$' AND status <> 'closed'`;
    await tx`UPDATE users SET active = false WHERE full_name LIKE 'YB keeper %' AND active`;
  });
  const [left] = await sql<{ standing: number; trucks: number; keepers: number }[]>`
    SELECT (SELECT count(*)::int FROM boxes b JOIN receipt_lots l ON l.id = b.lot_id JOIN receipts r ON r.id = l.receipt_id
             WHERE r.source_note LIKE 'yuk berish e2e %' AND b.status IN ('in_stock', 'ready_for_pickup', 'in_transit')) AS standing,
           (SELECT count(*)::int FROM batches WHERE code ~ '^YB[AB]-[0-9]{6}$' AND status <> 'closed') AS trucks,
           (SELECT count(*)::int FROM users WHERE full_name LIKE 'YB keeper %' AND active) AS keepers`;
  return left!;
}
