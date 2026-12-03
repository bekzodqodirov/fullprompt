import postgres from 'postgres';

/**
 * What «m9zzzk-tax-refund-mashina» mints and takes away, in one place so the
 * mint and the cleanup cannot disagree about which rows are the spec's
 * (yoldagi-yuk-fixture's shape).
 *
 * The owner's case (docs/TAX-REFUND-BITIMSIZ.md §J6, his 3a / 4a): a client
 * `TK<digits>`, a prixod at YW marked «🧾 Tax refund», its three cartons
 * RESERVED on a truck `TK<digits>-T` that is loading at Yiwu for Kashgar —
 * a plan-approved truck nobody has scanned yet, the one `aboardFilter` would
 * read as empty. Never the demo GS777, never a seeded deal (#183).
 */

export function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required to mint and clean this spec');
  return postgres(url, { max: 1, onnotice: () => {} });
}

export interface Run {
  marker: string;
  lotName: string;
}

export interface Minted {
  receiptId: string;
  truckId: string;
  truckCode: string;
}

export function newRun(): Run {
  const digits = String(Date.now()).slice(-6);
  return { marker: `TK${digits}`, lotName: `退税TK${digits}` };
}

export async function mint(sql: postgres.Sql, run: Run): Promise<Minted> {
  return sql.begin(async (tx) => {
    const [owner] = await tx<{ id: string }[]>`SELECT id FROM users WHERE phone = '+998900000001'`;
    const [yw] = await tx<{ id: string }[]>`SELECT id FROM warehouses WHERE code = 'YW'`;
    const [ka] = await tx<{ id: string }[]>`SELECT id FROM warehouses WHERE code = 'KA'`;
    if (!owner || !yw || !ka) throw new Error('the demo has no owner, YW or KA');
    const [client] = await tx<{ id: string }[]>`
      INSERT INTO clients (id, client_code, name)
      VALUES (gen_random_uuid(), ${run.marker}, ${`Tax refund ${run.marker}`})
      RETURNING id`;
    const [receipt] = await tx<{ id: string }[]>`
      INSERT INTO receipts (id, number, warehouse_id, client_id, status, confirmed_at, confirmed_by, source_note, created_by, created_at)
      VALUES (gen_random_uuid(), ${`${run.marker}-R`}, ${yw.id}, ${client!.id}, 'confirmed', now() - interval '2 days',
              ${owner.id}, ${run.marker}, ${owner.id}, now() - interval '2 days')
      RETURNING id`;
    const [lot] = await tx<{ id: string }[]>`
      INSERT INTO receipt_lots (id, receipt_id, seq, letter, cycle_no, product_name_zh, product_name_ru, box_count, dims_mode,
                                total_weight_kg, total_volume_m3)
      VALUES (gen_random_uuid(), ${receipt!.id}, 1, 'A', 1, ${run.lotName}, 'Возврат НДС груз', 3, 'mixed', 30.000, 0.1500)
      RETURNING id`;
    const truckCode = `${run.marker}-T`;
    const [truck] = await tx<{ id: string }[]>`
      INSERT INTO batches (id, code, origin_warehouse_id, dest_warehouse_id, status, created_by, created_at)
      VALUES (gen_random_uuid(), ${truckCode}, ${yw.id}, ${ka.id}, 'loading', ${owner.id}, now() - interval '1 day')
      RETURNING id`;
    // Reserved by an approved plan, never scanned: planned, on the truck's live pointer, still at Yiwu.
    await tx`
      INSERT INTO boxes (id, lot_id, short_code, seq_in_lot, status, current_batch_id, current_warehouse_id)
      SELECT gen_random_uuid(), ${lot!.id}, ${run.marker} || '-' || n, n, 'planned', ${truck!.id}, ${yw.id}
        FROM generate_series(1, 3) AS n`;
    await tx`INSERT INTO receipt_tax_refund (receipt_id, set_by) VALUES (${receipt!.id}, ${owner.id})`;
    return { receiptId: receipt!.id, truckId: truck!.id, truckCode };
  });
}

/**
 * Everything the spec made, gone — the mark, the reminder's claims and its
 * messages too (the e2e server's own sweep may have announced the truck while
 * the spec ran). Returns what still carries the marker, so a cleanup that
 * missed something fails the spec instead of leaving it for the next one.
 */
export async function cleanup(sql: postgres.Sql, run: Run): Promise<number> {
  await sql.begin(async (tx) => {
    const trucks = await tx<{ id: string }[]>`SELECT id FROM batches WHERE code = ${`${run.marker}-T`}`;
    const truckIds = trucks.map((t) => t.id);
    if (truckIds.length) {
      await tx`DELETE FROM notifications WHERE type = 'TaxRefundTruck' AND payload->>'batchId' IN ${tx(truckIds)}`;
      await tx`DELETE FROM tax_refund_alerts WHERE batch_id IN ${tx(truckIds)}`;
    }
    const lots = await tx<{ id: string }[]>`
      SELECT l.id FROM receipt_lots l JOIN receipts r ON r.id = l.receipt_id WHERE r.number = ${`${run.marker}-R`}`;
    const lotIds = lots.map((l) => l.id);
    if (lotIds.length) {
      await tx`DELETE FROM boxes WHERE lot_id IN ${tx(lotIds)}`;
      await tx`DELETE FROM receipt_lots WHERE id IN ${tx(lotIds)}`;
    }
    await tx`DELETE FROM batches WHERE code = ${`${run.marker}-T`}`;
    // receipt_tax_refund goes with its prixod (ON DELETE CASCADE).
    await tx`DELETE FROM receipts WHERE number = ${`${run.marker}-R`}`;
    await tx`DELETE FROM clients WHERE client_code = ${run.marker}`;
  });
  const [left] = await sql<{ n: number }[]>`
    SELECT ((SELECT count(*) FROM clients WHERE client_code = ${run.marker})
          + (SELECT count(*) FROM batches WHERE code = ${`${run.marker}-T`})
          + (SELECT count(*) FROM receipts WHERE number = ${`${run.marker}-R`}))::int AS n`;
  return left!.n;
}
