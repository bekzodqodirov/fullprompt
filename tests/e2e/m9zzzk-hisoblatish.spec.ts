import 'dotenv/config';
import postgres from 'postgres';
import { expect, test } from '@playwright/test';
import { login } from './prixod-xabari-landing';

/**
 * «🧮 Hisoblatishga yuborish» from a prixod (0153, docs/TAX-REFUND-BITIMSIZ.md
 * §J9): the seller opens his deal-less prixod's send page on a phone, says what
 * is to be calculated, types a dona and a netto on the goods line, and presses
 * — the deal opens by itself, the prixod goes onto it, the job lands in the VED
 * queue sent FROM the prixod, and the way back is the card at its deal block.
 * The VED gets no form (he receives the job).
 *
 * Everything is this spec's own: one client of the demo seller (never GS777,
 * never a seeded deal) and its prixod at YW; the request it opens is closed in
 * the final TEST, and every row it made is deleted there (#523).
 */

test.describe.configure({ mode: 'serial' });

const SELLER_PHONE = '+998900000009';
const VED_PHONE = '+998900000004';
const MARKER = `HZ${String(Date.now()).slice(-5)}`;

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required to mint and clean this spec');
  return postgres(url, { max: 1, onnotice: () => {} });
}

let receiptId = '';

test('mint the seller’s client and a deal-less prixod at YW', async () => {
  const sql = database();
  try {
    const [seller] = await sql<{ id: string }[]>`SELECT id FROM users WHERE phone = ${SELLER_PHONE}`;
    const [yw] = await sql<{ id: string }[]>`SELECT id FROM warehouses WHERE code = 'YW'`;
    if (!seller || !yw) throw new Error('the demo lacks the seller or YW');
    const [client] = await sql<{ id: string }[]>`
      INSERT INTO clients (id, client_code, name, phones, sales_manager_id)
      VALUES (gen_random_uuid(), ${MARKER}, ${`Hisoblatish ${MARKER}`}, '[]'::jsonb, ${seller.id}) RETURNING id`;
    const [receipt] = await sql<{ id: string }[]>`
      INSERT INTO receipts (id, number, warehouse_id, client_id, sales_manager_id, status, confirmed_at, confirmed_by, created_by)
      VALUES (gen_random_uuid(), ${`${MARKER}R`}, ${yw.id}, ${client!.id}, ${seller.id}, 'confirmed', now(), ${seller.id}, ${seller.id})
      RETURNING id`;
    await sql`
      INSERT INTO receipt_lots (id, receipt_id, seq, letter, product_name_zh, product_name_ru, box_count, dims_mode, total_weight_kg, total_volume_m3)
      VALUES (gen_random_uuid(), ${receipt!.id}, 1, 'A', ${`夹克 ${MARKER}`}, ${`Kurtka ${MARKER}`}, 6, 'mixed', 180, 1.5)`;
    receiptId = receipt!.id;
  } finally {
    await sql.end();
  }
});

test('the VED gets no form — he receives this job', async ({ page }) => {
  await login(page, VED_PHONE);
  await page.goto(`/receipts/${receiptId}/hisob`);
  await expect(page.getByTestId('hisob-refused')).toHaveAttribute('data-code', 'forbidden');
  await expect(page.getByTestId('hisob-form')).toHaveCount(0);
});

test('the seller sends his prixod from the phone: a new deal, the prixod on it, the job in the queue', async ({ page }) => {
  await login(page, SELLER_PHONE);
  await page.goto(`/receipts/${receiptId}/hisob`);
  await expect(page.getByTestId('hisob-goods')).toContainText(`Kurtka ${MARKER}`);
  await expect(page.getByTestId('hisob-state')).toHaveAttribute('data-state', 'no_deal');
  // No open deal: a new one opens by itself (13a) — nothing to choose.
  await expect(page.getByTestId('hisob-deal-new')).toBeVisible();
  // YW is in China: the road is offered.
  await expect(page.getByTestId('hisob-section-yolkira')).toBeVisible();
  await page.getByTestId('hisob-section-rastamojka').click();
  await page.getByTestId('hisob-pieces-0').fill('120');
  await page.getByTestId('hisob-netto-0').fill('150');
  await expect(page.getByTestId('hisob-asks')).toBeVisible();
  // One column, nothing past the edge — read in ONE evaluate, in the default
  // locale (ru), at the phone's width.
  const widths = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    view: document.documentElement.clientWidth,
    input: getComputedStyle(document.querySelector('[data-testid="hisob-pieces-0"]')!).fontSize,
  }));
  expect(widths.doc).toBeLessThanOrEqual(widths.view);
  // 16 px: a phone does not zoom into the box.
  expect(widths.input).toBe('16px');
  await page.getByTestId('hisob-send').click();
  await expect(page.getByTestId('hisob-sent')).toBeVisible();
  await page.getByTestId('hisob-back').click();
  await expect(page).toHaveURL(new RegExp(`/receipts/${receiptId}\\?bitim=1$`));

  const sql = database();
  try {
    const rows = await sql<{ deal_id: string | null; owner_id: string | null; requests: number; sent: number }[]>`
      SELECT r.deal_id, d.owner_id,
             (SELECT count(*)::int FROM calc_requests q WHERE q.entity_type = 'deal' AND q.entity_id = r.deal_id) AS requests,
             (SELECT count(*)::int FROM calc_request_receipts x WHERE x.receipt_id = r.id) AS sent
        FROM receipts r LEFT JOIN deals d ON d.id = r.deal_id
       WHERE r.id = ${receiptId}`;
    expect(rows[0]!.deal_id).not.toBeNull();
    expect(rows[0]!.requests).toBe(1);
    expect(rows[0]!.sent).toBe(1);
  } finally {
    await sql.end();
  }
});

test('a second visit: the job is running — no second form', async ({ page }) => {
  await login(page, SELLER_PHONE);
  await page.goto(`/receipts/${receiptId}/hisob`);
  await expect(page.getByTestId('hisob-refused')).toHaveAttribute('data-code', 'already_in_calc');
});

test('cleanup: the request closed, then every row this spec made deleted', async () => {
  const sql = database();
  try {
    const [client] = await sql<{ id: string }[]>`SELECT id FROM clients WHERE client_code = ${MARKER}`;
    expect(client).toBeDefined();
    const deals = await sql<{ id: string }[]>`SELECT id FROM deals WHERE client_id = ${client!.id}`;
    const dealIds = deals.map((d) => d.id);
    const requests = dealIds.length
      ? await sql<{ id: string; task_id: string | null }[]>`
          SELECT id, task_id FROM calc_requests WHERE entity_type = 'deal' AND entity_id IN ${sql(dealIds)}`
      : [];
    // Closed first (a request nobody is working must not sit in the VED's queue
    // for the next spec), then removed.
    if (requests.length) {
      const ids = requests.map((r) => r.id);
      await sql`UPDATE calc_requests SET completed_at = now(), completed_via = 'returned' WHERE id IN ${sql(ids)} AND completed_at IS NULL`;
      await sql`UPDATE receipts SET calc_request_id = NULL WHERE calc_request_id IN ${sql(ids)}`;
      await sql`DELETE FROM calc_request_items WHERE request_id IN ${sql(ids)}`;
      await sql`DELETE FROM calc_requests WHERE id IN ${sql(ids)}`;
      const tasks = requests.map((r) => r.task_id).filter((t): t is string => Boolean(t));
      if (tasks.length) {
        await sql`DELETE FROM events WHERE entity_id IN ${sql(tasks)}`;
        await sql`DELETE FROM tasks WHERE id IN ${sql(tasks)}`;
      }
    }
    await sql`UPDATE receipts SET deal_id = NULL WHERE client_id = ${client!.id}`;
    await sql`DELETE FROM receipt_lots WHERE receipt_id IN (SELECT id FROM receipts WHERE client_id = ${client!.id})`;
    await sql`DELETE FROM events WHERE entity_id IN (SELECT id FROM receipts WHERE client_id = ${client!.id})`;
    await sql`DELETE FROM receipts WHERE client_id = ${client!.id}`;
    if (dealIds.length) {
      await sql`DELETE FROM crm_activities WHERE entity_type = 'deal' AND entity_id IN ${sql(dealIds)}`;
      await sql`DELETE FROM events WHERE entity_id IN ${sql(dealIds)}`;
      await sql`DELETE FROM deals WHERE id IN ${sql(dealIds)}`;
    }
    await sql`DELETE FROM clients WHERE id = ${client!.id}`;
    const left = await sql`SELECT 1 FROM clients WHERE client_code = ${MARKER}`;
    expect(left).toHaveLength(0);
  } finally {
    await sql.end();
  }
});
