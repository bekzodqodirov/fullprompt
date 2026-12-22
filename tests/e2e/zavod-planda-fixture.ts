import type postgres from 'postgres';

export { database } from './yoldagi-yuk-fixture';

/**
 * What «m9zzzm-zavod-planda» mints and gives back (yoldagi-yuk-fixture's
 * shape): a client, a factory and a trip to YW that has not set off, bringing
 * the client's two goods — one of which the factory gave no weight or volume
 * for — and an unclaimed marking's. Nothing of it was ever received.
 */

export interface Run {
  marker: string;
  trip: string;
  plate: string;
  factory: string;
  marking: string;
}

export function newRun(): Run {
  const digits = String(Date.now()).slice(-6);
  return {
    marker: `ZP${digits}`,
    trip: `ZR-${digits}`,
    plate: `浙Z${digits}`,
    factory: `Zavod ${digits}`,
    marking: `MANIKEN${digits}`,
  };
}

export async function mint(sql: postgres.Sql, run: Run): Promise<void> {
  await sql.begin(async (tx) => {
    const [owner] = await tx<{ id: string }[]>`SELECT id FROM users WHERE phone = '+998900000001'`;
    const [yw] = await tx<{ id: string }[]>`SELECT id FROM warehouses WHERE code = 'YW'`;
    if (!owner || !yw) throw new Error('the demo has no owner or YW');
    const [client] = await tx<{ id: string }[]>`
      INSERT INTO clients (id, client_code, name) VALUES (gen_random_uuid(), ${run.marker}, ${`Zavod ${run.marker}`})
      RETURNING id`;
    const [factory] = await tx<{ id: string }[]>`
      INSERT INTO factories (id, name, created_by) VALUES (gen_random_uuid(), ${run.factory}, ${owner.id}) RETURNING id`;
    const [trip] = await tx<{ id: string }[]>`
      INSERT INTO pickups (id, code, dest_warehouse_id, status, vehicle_plate, created_by)
      VALUES (gen_random_uuid(), ${run.trip}, ${yw.id}, 'planned', ${run.plate}, ${owner.id}) RETURNING id`;
    const [stop] = await tx<{ id: string }[]>`
      INSERT INTO pickup_stops (id, pickup_id, seq, factory_id)
      VALUES (gen_random_uuid(), ${trip!.id}, 1, ${factory!.id}) RETURNING id`;
    await tx`
      INSERT INTO pickup_lines (id, stop_id, client_id, marking, goods, factory_boxes, weight_kg, volume_m3)
      VALUES (gen_random_uuid(), ${stop!.id}, ${client!.id}, NULL, 'Stul', 10, 100, 0.5),
             (gen_random_uuid(), ${stop!.id}, ${client!.id}, NULL, 'Stol', 4, NULL, NULL),
             (gen_random_uuid(), ${stop!.id}, NULL, ${run.marking}, 'Maniken', 7, 70, 0.7)`;
  });
}

/** Everything of the run, gone; returns what still carries its marker. */
export async function cleanup(sql: postgres.Sql, run: Run): Promise<number> {
  await sql.begin(async (tx) => {
    const plans = await tx<{ id: string; batch_id: string | null }[]>`
      SELECT DISTINCT p.id, p.batch_id FROM load_plans p
        JOIN load_plan_versions v ON v.plan_id = p.id
        JOIN plan_factory_loads fl ON fl.version_id = v.id
        JOIN pickups t ON t.id = fl.pickup_id WHERE t.code = ${run.trip}`;
    for (const plan of plans) {
      await tx`DELETE FROM plan_factory_loads WHERE version_id IN (SELECT id FROM load_plan_versions WHERE plan_id = ${plan.id})`;
      await tx`DELETE FROM load_plan_versions WHERE plan_id = ${plan.id}`;
      await tx`DELETE FROM load_plans WHERE id = ${plan.id}`;
      if (plan.batch_id) {
        await tx`DELETE FROM driver_devices WHERE batch_id = ${plan.batch_id}`;
        await tx`DELETE FROM batches WHERE id = ${plan.batch_id}`;
      }
    }
    await tx`DELETE FROM pickups WHERE code = ${run.trip}`;
    await tx`DELETE FROM factories WHERE name = ${run.factory}`;
    await tx`DELETE FROM clients WHERE client_code = ${run.marker}`;
  });
  const [left] = await sql<{ n: number }[]>`
    SELECT ((SELECT count(*) FROM clients WHERE client_code = ${run.marker})
          + (SELECT count(*) FROM factories WHERE name = ${run.factory})
          + (SELECT count(*) FROM pickups WHERE code = ${run.trip}))::int AS n`;
  return left!.n;
}
