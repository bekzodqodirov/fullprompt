import postgres from 'postgres';

/**
 * What «m9zzzv-fura-invoysi» mints and takes away: a client `FV<digits>`, one
 * carton lot whose tarkib holds two goods, a truck loading at Yiwu, and a
 * customs base of three declarations of the spec's own code — and a second
 * truck of thirty goods, the size he meets every week. A ready base is
 * CONFIGURATION for every later spec (#183), so the cleanup takes it too.
 */
export function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required to mint and clean this spec');
  return postgres(url, { max: 1, onnotice: () => {} });
}

export interface Run {
  marker: string;
  code: string;
}

export function newRun(): Run {
  const digits = String(Date.now()).slice(-6);
  return { marker: `FV${digits}`, code: `8471${digits}` };
}

export async function mint(sql: postgres.Sql, run: Run): Promise<{ truckId: string; receiptId: string; longTruckId: string }> {
  return sql.begin(async (tx) => {
    const one = async (rows: Promise<{ id: string }[]>) => (await rows)[0]!.id;
    const owner = await one(tx<{ id: string }[]>`SELECT id FROM users WHERE phone = '+998900000001'`);
    const yw = await one(tx<{ id: string }[]>`SELECT id FROM warehouses WHERE code = 'YW'`);
    const ka = await one(tx<{ id: string }[]>`SELECT id FROM warehouses WHERE code = 'KA'`);
    const client = await one(tx<{ id: string }[]>`
      INSERT INTO clients (id, client_code, name) VALUES (gen_random_uuid(), ${run.marker}, ${`Fura ${run.marker}`}) RETURNING id`);
    const receiptId = await one(tx<{ id: string }[]>`
      INSERT INTO receipts (id, number, warehouse_id, client_id, status, confirmed_at, confirmed_by, created_by)
      VALUES (gen_random_uuid(), ${`${run.marker}-R`}, ${yw}, ${client}, 'confirmed', now(), ${owner}, ${owner}) RETURNING id`);
    const lot = await one(tx<{ id: string }[]>`
      INSERT INTO receipt_lots (id, receipt_id, seq, letter, cycle_no, product_name_zh, product_name_ru, box_count, dims_mode, total_weight_kg, total_volume_m3)
      VALUES (gen_random_uuid(), ${receiptId}, 1, 'A', 1, ${`配件${run.marker}`}, 'Компьютерные принадлежности', 4, 'mixed', 100, 1) RETURNING id`);
    await tx`INSERT INTO lot_compositions (lot_id, seen_box_count, saved_by) VALUES (${lot}, 4, ${owner})`;
    await tx`INSERT INTO lot_composition_lines (id, lot_id, seq, name, pieces, cartons, weight_kg, volume_m3, tnved_code) VALUES
      (gen_random_uuid(), ${lot}, 1, ${`Мышь компьютерная беспроводная ${run.marker}`}, 200, 2, 40, 0.5, ${run.code}),
      (gen_random_uuid(), ${lot}, 2, ${`Клавиатура ${run.marker}`}, 100, 2, 60, 0.5, null)`;
    const truckId = await one(tx<{ id: string }[]>`
      INSERT INTO batches (id, code, origin_warehouse_id, dest_warehouse_id, status, created_by)
      VALUES (gen_random_uuid(), ${`${run.marker}-T`}, ${yw}, ${ka}, 'loading', ${owner}) RETURNING id`);
    await tx`
      INSERT INTO boxes (id, lot_id, short_code, seq_in_lot, status, current_batch_id, current_warehouse_id)
      SELECT gen_random_uuid(), ${lot}, ${run.marker} || '-' || n, n, 'loading', ${truckId}, ${yw} FROM generate_series(1, 4) AS n`;
    const longTruckId = await one(tx<{ id: string }[]>`
      INSERT INTO batches (id, code, origin_warehouse_id, dest_warehouse_id, status, created_by)
      VALUES (gen_random_uuid(), ${`${run.marker}-L`}, ${yw}, ${ka}, 'loading', ${owner}) RETURNING id`);
    for (const letter of ['B', 'C']) {
      const many = await one(tx<{ id: string }[]>`
        INSERT INTO receipt_lots (id, receipt_id, seq, letter, cycle_no, product_name_zh, product_name_ru, box_count, dims_mode, total_weight_kg, total_volume_m3)
        VALUES (gen_random_uuid(), ${receiptId}, ${letter === 'B' ? 2 : 3}, ${letter}, 1, ${`杂货${letter}${run.marker}`}, 'Разные товары', 15, 'mixed', 300, 3) RETURNING id`);
      await tx`INSERT INTO lot_compositions (lot_id, seen_box_count, saved_by) VALUES (${many}, 15, ${owner})`;
      await tx`
        INSERT INTO lot_composition_lines (id, lot_id, seq, name, pieces, cartons, weight_kg, volume_m3, tnved_code)
        SELECT gen_random_uuid(), ${many}, n, 'Товар ' || ${letter} || n || ' для дома и кухни, набор из нержавеющей стали с крышкой', n * 10, 1, 20, 0.2,
               CASE WHEN n = 15 THEN NULL WHEN n > 12 THEN ${run.code} ELSE '73239300' || (10 + n) END
        FROM generate_series(1, 15) AS n`;
      await tx`
        INSERT INTO boxes (id, lot_id, short_code, seq_in_lot, status, current_batch_id, current_warehouse_id)
        SELECT gen_random_uuid(), ${many}, ${run.marker + letter} || '-' || n, n, 'loading', ${longTruckId}, ${yw} FROM generate_series(1, 15) AS n`;
    }
    const base = await one(tx<{ id: string }[]>`
      INSERT INTO customs_import_batches (id, file_name, status) VALUES (gen_random_uuid(), ${run.marker}, 'ready') RETURNING id`);
    for (const [no, item, days, price, kg] of [['0005365', '2', 20, 1.3, 0.21], ['0007711', '1', 30, 1.25, 0.9], ['0001122', '7', 85, 1.26, 0.2]] as const) {
      await tx`
        INSERT INTO customs_import_rows (batch_id, tnved_code, name, name_norm, unit, price_per_unit_usd, netto_kg, customs_value_usd, weight_per_unit_kg, declared_at, declaration_no, item_no, origin_country)
        VALUES (${base}, ${run.code}, 'Манипулятор «мышь» компьютерный, беспроводной', 'манипулятор мышь компьютерный беспроводной', 'dona', ${price}, 10, 13, ${kg},
                (now() AT TIME ZONE 'Asia/Tashkent')::date - ${days}::int, ${`08004/${run.marker}/${no}`}, ${item}, 'КИТАЙ')`;
    }
    return { truckId, receiptId, longTruckId };
  });
}

/** Everything the spec made, gone; answers what still carries the marker. */
export async function cleanup(sql: postgres.Sql, run: Run): Promise<number> {
  await sql.begin(async (tx) => {
    const lots = (await tx<{ id: string }[]>`
      SELECT l.id FROM receipt_lots l JOIN receipts r ON r.id = l.receipt_id WHERE r.number = ${`${run.marker}-R`}`).map((l) => l.id);
    if (lots.length) {
      await tx`DELETE FROM boxes WHERE lot_id IN ${tx(lots)}`;
      await tx`DELETE FROM receipt_lots WHERE id IN ${tx(lots)}`;
      await tx`DELETE FROM attachments WHERE entity_id IN ${tx(lots)}`;
    }
    await tx`DELETE FROM batches WHERE code IN (${`${run.marker}-T`}, ${`${run.marker}-L`})`;
    await tx`DELETE FROM receipts WHERE number = ${`${run.marker}-R`}`;
    await tx`DELETE FROM clients WHERE client_code = ${run.marker}`;
    await tx`DELETE FROM customs_import_batches WHERE file_name = ${run.marker}`;
  });
  const [left] = await sql<{ n: number }[]>`
    SELECT ((SELECT count(*) FROM clients WHERE client_code = ${run.marker})
          + (SELECT count(*) FROM batches WHERE code IN (${`${run.marker}-T`}, ${`${run.marker}-L`}))
          + (SELECT count(*) FROM customs_import_batches WHERE file_name = ${run.marker}))::int AS n`;
  return left!.n;
}
