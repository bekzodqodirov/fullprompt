import postgres from 'postgres';

/**
 * What «m9zzzk-bitimsiz» mints and gives back, in one place so the mint and the cleanup
 * cannot disagree about which rows are the spec's (the sotuvchi-yuk fixture's shape).
 *
 * «Bitimsiz / hisobsiz yuk» (0153): three clients, each with a confirmed prixod at YW and
 * one live carton —
 *  - `BZ<4 digits>M`: the demo SELLER's client, the prixod on no deal (❌);
 *  - `BZ<4 digits>T`: the demo SELLER's client, the prixod on his deal whose price was
 *    TYPED by hand (⚠️) — a quote nobody may print on these screens (law 4);
 *  - `BZ<4 digits>N`: nobody's client (no seller) — «Sotuvchisiz», the office's.
 * Nothing here is configuration; the cleanup TEST deletes it all (#523).
 */

export const SELLER_PHONE = '+998900000009';
export const OWNER_PHONE = '+998900000001';
/** The typed quote on `T`'s deal — in no rendering of these screens. */
export const QUOTE = '86421.37';

export function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required to mint and clean this spec');
  return postgres(url, { max: 1, onnotice: () => {} });
}

export interface Run {
  marker: string;
}

export function newRun(): Run {
  return { marker: `BZ${String(Date.now()).slice(-4)}` };
}

export interface Minted {
  noDeal: { receiptId: string; number: string };
  typed: { receiptId: string; number: string; dealCode: string };
  nobody: { receiptId: string; number: string };
}

export async function mint(sql: postgres.Sql, run: Run): Promise<Minted> {
  return sql.begin(async (tx) => {
    const [owner] = await tx<{ id: string }[]>`SELECT id FROM users WHERE phone = ${OWNER_PHONE}`;
    const [seller] = await tx<{ id: string }[]>`SELECT id FROM users WHERE phone = ${SELLER_PHONE}`;
    const [yw] = await tx<{ id: string }[]>`SELECT id FROM warehouses WHERE code = 'YW'`;
    const [stage] = await tx<{ id: string }[]>`
      SELECT id FROM deal_stages WHERE active AND kind = 'open' ORDER BY sort_order LIMIT 1`;
    if (!owner || !seller || !yw || !stage) throw new Error('the demo lacks the owner, the seller, YW or an open stage');
    const one = async (letter: 'M' | 'T' | 'N', manager: string | null, quote: string | null) => {
      const code = `${run.marker}${letter}`;
      const [client] = await tx<{ id: string }[]>`
        INSERT INTO clients (id, client_code, name, phones, sales_manager_id)
        VALUES (gen_random_uuid(), ${code}, ${`Bitimsiz yuk ${code}`}, ${tx.json([])}, ${manager})
        RETURNING id`;
      const dealCode = `${code}-D`;
      let dealId: string | null = null;
      if (quote) {
        const [deal] = await tx<{ id: string }[]>`
          INSERT INTO deals (id, code, client_id, stage_id, owner_id, title, quoted_amount, quoted_currency, created_by)
          VALUES (gen_random_uuid(), ${dealCode}, ${client!.id}, ${stage.id}, ${manager}, ${`Bitimsiz ${letter}`},
                  ${quote}, 'USD', ${owner.id})
          RETURNING id`;
        dealId = deal!.id;
      }
      const number = `${code}-R`;
      const [receipt] = await tx<{ id: string }[]>`
        INSERT INTO receipts (id, number, warehouse_id, client_id, deal_id, sales_manager_id, status, confirmed_at, confirmed_by,
                              source_note, created_by, created_at, received_at)
        VALUES (gen_random_uuid(), ${number}, ${yw.id}, ${client!.id}, ${dealId}, ${manager}, 'confirmed',
                now() - interval '2 days', ${owner.id}, ${run.marker}, ${owner.id}, now() - interval '2 days',
                now() - interval '2 days')
        RETURNING id`;
      const [lot] = await tx<{ id: string }[]>`
        INSERT INTO receipt_lots (id, receipt_id, seq, letter, cycle_no, product_name_zh, product_name_ru, box_count, dims_mode,
                                  total_weight_kg, total_volume_m3)
        VALUES (gen_random_uuid(), ${receipt!.id}, 1, 'A', 1, ${'货物'}, ${`Bitimsiz tovar ${letter}`}, 1, 'mixed', 12.000, 0.1500)
        RETURNING id`;
      await tx`
        INSERT INTO boxes (id, lot_id, short_code, seq_in_lot, status, current_warehouse_id)
        VALUES (gen_random_uuid(), ${lot!.id}, ${`${code}-1`}, 1, 'in_stock', ${yw.id})`;
      return { receiptId: receipt!.id, number, dealCode };
    };
    const noDeal = await one('M', seller.id, null);
    const typed = await one('T', seller.id, QUOTE);
    const nobody = await one('N', null, null);
    return {
      noDeal: { receiptId: noDeal.receiptId, number: noDeal.number },
      typed: { receiptId: typed.receiptId, number: typed.number, dealCode: typed.dealCode },
      nobody: { receiptId: nobody.receiptId, number: nobody.number },
    };
  });
}

/** Everything any run of this spec minted — found by the marker's shape, never by ids a dead run lost. */
export async function cleanupAll(sql: postgres.Sql): Promise<number> {
  const clients = await sql<{ id: string }[]>`
    SELECT id FROM clients WHERE client_code ~ '^BZ[0-9]{4}[MTN]$' AND name = 'Bitimsiz yuk ' || client_code`;
  for (const client of clients) {
    await sql.begin(async (tx) => {
      const receiptIds = (await tx<{ id: string }[]>`SELECT id FROM receipts WHERE client_id = ${client.id}`).map((r) => r.id);
      if (receiptIds.length > 0) {
        const lotIds = (await tx<{ id: string }[]>`SELECT id FROM receipt_lots WHERE receipt_id IN ${tx(receiptIds)}`).map((r) => r.id);
        if (lotIds.length > 0) {
          await tx`DELETE FROM box_movements WHERE box_id IN (SELECT id FROM boxes WHERE lot_id IN ${tx(lotIds)})`;
          await tx`DELETE FROM boxes WHERE lot_id IN ${tx(lotIds)}`;
          await tx`DELETE FROM receipt_lots WHERE id IN ${tx(lotIds)}`;
        }
        await tx`DELETE FROM notifications WHERE event_id IN (SELECT id FROM events WHERE entity_id IN ${tx(receiptIds)})`;
        await tx`DELETE FROM events WHERE entity_id IN ${tx(receiptIds)}`;
        await tx`DELETE FROM receipts WHERE id IN ${tx(receiptIds)}`;
      }
      const dealIds = (await tx<{ id: string }[]>`SELECT id FROM deals WHERE client_id = ${client.id}`).map((r) => r.id);
      if (dealIds.length > 0) {
        await tx`DELETE FROM notifications WHERE event_id IN (SELECT id FROM events WHERE entity_id IN ${tx(dealIds)})`;
        await tx`DELETE FROM events WHERE entity_id IN ${tx(dealIds)}`;
        await tx`DELETE FROM deals WHERE id IN ${tx(dealIds)}`;
      }
      await tx`DELETE FROM clients WHERE id = ${client.id}`;
    });
  }
  return clients.length;
}
