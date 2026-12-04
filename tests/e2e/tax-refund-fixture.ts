import postgres from 'postgres';

/**
 * One prixod for the «🧾 Tax refund» spec (0153, docs/TAX-REFUND-BITIMSIZ.md
 * §J12), minted by SQL and removed by SQL: its OWN client — managed by the
 * demo seller, so she is «the prixod's own seller» — and one lot of two
 * cartons on Yiwu's shelf. Never GS777, never a seeded deal.
 *
 * Nothing here is configuration (#183). The spec's presses write audit rows
 * (audit_log takes no DELETE and has no FK to a receipt), so `clean` removes
 * the prixod and its client and leaves the History rows; it is called from a
 * final TEST after the untick, never from an `afterAll` (round 57).
 */
export interface TaxRefundRun {
  /** Run-scoped: the client's code, and the prefix of the prixod's number and its cartons. */
  prefix: string;
}

const SELLER = '+998900000009';

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required to mint and clean this spec');
  return postgres(url, { max: 1, onnotice: () => {} });
}

export async function mintTaxRefund(run: TaxRefundRun): Promise<{ receiptId: string }> {
  const sql = database();
  try {
    return await sql.begin(async (tx) => {
      const [owner] = await tx<{ id: string }[]>`SELECT id FROM users WHERE phone = '+998900000001'`;
      const [seller] = await tx<{ id: string }[]>`SELECT id FROM users WHERE phone = ${SELLER}`;
      const [yw] = await tx<{ id: string }[]>`SELECT id FROM warehouses WHERE code = 'YW'`;
      if (!owner || !seller || !yw) throw new Error('the demo lacks the owner, the seller or YW');
      const [client] = await tx<{ id: string }[]>`
        INSERT INTO clients (id, client_code, name, sales_manager_id)
        VALUES (gen_random_uuid(), ${run.prefix}, ${`Tax refund mijozi ${run.prefix}`}, ${seller.id}) RETURNING id`;
      const [receipt] = await tx<{ id: string }[]>`
        INSERT INTO receipts (id, number, warehouse_id, client_id, status, confirmed_at, created_by, source_note)
        VALUES (gen_random_uuid(), ${`${run.prefix}-P`}, ${yw.id}, ${client!.id}, 'confirmed', now(), ${owner.id}, ${run.prefix})
        RETURNING id`;
      const [lot] = await tx<{ id: string }[]>`
        INSERT INTO receipt_lots (id, receipt_id, seq, letter, dims_mode, product_name_zh, product_name_ru, box_count, total_weight_kg, total_volume_m3)
        VALUES (gen_random_uuid(), ${receipt!.id}, 1, 'A', 'mixed', '退税货', 'Kurtka', 2, '20.000', '0.2000')
        RETURNING id`;
      for (let i = 1; i <= 2; i += 1) {
        await tx`
          INSERT INTO boxes (id, lot_id, short_code, seq_in_lot, status, current_warehouse_id)
          VALUES (gen_random_uuid(), ${lot!.id}, ${`${run.prefix}T${i}`}, ${i}, 'in_stock', ${yw.id})`;
      }
      return { receiptId: receipt!.id };
    });
  } finally {
    await sql.end();
  }
}

/** Is the prixod ticked, read off the table itself. */
export async function taxRefundOf(receiptId: string): Promise<boolean> {
  const sql = database();
  try {
    const rows = await sql<{ on: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM receipt_tax_refund WHERE receipt_id = ${receiptId}) AS on`;
    return rows[0]?.on === true;
  } finally {
    await sql.end();
  }
}

export async function cleanTaxRefund(run: TaxRefundRun): Promise<number> {
  const sql = database();
  try {
    return await sql.begin(async (tx) => {
      const lots = await tx<{ id: string }[]>`
        SELECT l.id FROM receipt_lots l JOIN receipts r ON r.id = l.receipt_id WHERE r.source_note = ${run.prefix}`;
      const lotIds = lots.map((l) => l.id);
      if (lotIds.length > 0) {
        await tx`DELETE FROM box_movements WHERE box_id IN (SELECT id FROM boxes WHERE lot_id IN ${tx(lotIds)})`;
        await tx`DELETE FROM boxes WHERE lot_id IN ${tx(lotIds)}`;
        await tx`DELETE FROM receipt_lots WHERE id IN ${tx(lotIds)}`;
      }
      // `receipt_tax_refund` goes with its prixod (ON DELETE CASCADE).
      await tx`DELETE FROM receipts WHERE source_note = ${run.prefix}`;
      await tx`DELETE FROM clients WHERE client_code = ${run.prefix}`;
      const [left] = await tx<{ n: number }[]>`
        SELECT (SELECT count(*) FROM receipts WHERE source_note = ${run.prefix})::int
             + (SELECT count(*) FROM clients WHERE client_code = ${run.prefix})::int AS n`;
      return left?.n ?? 0;
    });
  } finally {
    await sql.end();
  }
}
