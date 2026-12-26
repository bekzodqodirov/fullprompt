import { expect, test, type Page } from '@playwright/test';
import { cleanup, database, mint, newRun, type Minted } from './tax-refund-mashina-fixture';

/**
 * One client's invoice for several prixods, on a phone (0172, the owner, 2026-12-26; docs/MIJOZ-INVOYSI.md):
 *
 *  1. the first prixod holds the invoice, the second is tied to it — and the cell of each says so;
 *  2. the second did not fit: the truck says which cargo of the invoice is not aboard;
 *  3. «Jo'natish» to abroad asks the invoices, then the refund papers, then the refund's own hold, and the «Lenta»
 *     keeps every answer.
 */
const LOGIST = '+998900000003';
const PASSWORD = 'demo1234';
const run = newRun();
let minted: Minted;
let second = '';
const SECOND = `${run.marker}-R2`;

test.describe.configure({ mode: 'serial' });

async function login(page: Page) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(LOGIST);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

async function fitsTheScreen(page: Page) {
  const { client, scroll } = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(scroll, `document ${scroll}px in a ${client}px screen`).toBeLessThanOrEqual(client);
}

test('mint: a loaded truck to Tashkent, and a second prixod of the client left at Yiwu', async () => {
  const sql = database();
  try {
    minted = await mint(sql, run);
    await sql`UPDATE batches SET dest_warehouse_id = (SELECT id FROM warehouses WHERE country = 'UZ' AND active ORDER BY code LIMIT 1) WHERE id = ${minted.truckId}`;
    await sql`UPDATE boxes SET status = 'loading' WHERE current_batch_id = ${minted.truckId}`;
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO receipts (id, number, warehouse_id, client_id, status, confirmed_at, confirmed_by, created_by)
      SELECT gen_random_uuid(), ${SECOND}, warehouse_id, client_id, 'confirmed', now(), confirmed_by, created_by
        FROM receipts WHERE id = ${minted.receiptId} RETURNING id`;
    second = row!.id;
    await sql`
      WITH lot AS (
        INSERT INTO receipt_lots (id, receipt_id, seq, letter, cycle_no, product_name_zh, product_name_ru, box_count, dims_mode, total_weight_kg, total_volume_m3)
        VALUES (gen_random_uuid(), ${second}, 1, 'B', 1, '鞋', 'Обувь', 2, 'mixed', 20.000, 0.2000) RETURNING id, (SELECT warehouse_id FROM receipts WHERE id = ${minted.receiptId}) AS wh)
      INSERT INTO boxes (id, lot_id, short_code, seq_in_lot, status, current_warehouse_id)
      SELECT gen_random_uuid(), lot.id, ${run.marker} || '-B' || n, n, 'in_stock', lot.wh FROM lot, generate_series(1, 2) AS n`;
  } finally {
    await sql.end();
  }
});

test('one prixod holds the invoice, the other is tied to it', async ({ page }) => {
  await login(page);
  await page.goto(`/receipts/${minted.receiptId}`);
  const cell = page.getByTestId('receipt-client-invoice');
  await page.getByTestId('receipt-client-invoice-toggle').click();
  await expect(cell).toHaveAttribute('data-on', '1');
  await cell.locator('input[type="file"]').setInputFiles({
    name: `inv-${run.marker}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF'),
  });
  await expect(cell.getByTitle(`inv-${run.marker}.pdf`)).toBeVisible();

  await page.goto(`/receipts/${second}`);
  // The mark is not spread to it by itself, and both ways are open.
  await expect(cell).toHaveAttribute('data-on', '0');
  await expect(page.getByTestId('receipt-client-invoice-toggle')).toBeVisible();
  await page.getByTestId('receipt-client-invoice-target').selectOption(minted.receiptId);
  await fitsTheScreen(page);
  await page.getByTestId('receipt-client-invoice-tie').click();
  await expect(cell).toHaveAttribute('data-tied', '1');
  await expect(page.getByTestId('receipt-client-invoice-home')).toContainText(`${run.marker}-R`);
  await expect(page.getByTestId('receipt-client-invoice-home').getByRole('link', { name: `inv-${run.marker}.pdf` })).toBeVisible();
  await expect(page.getByTestId('receipt-client-invoice-missing')).toHaveCount(0);
  await fitsTheScreen(page);
});

test('«Jo‘natish» asks the invoices, then the refund papers, and the «Lenta» keeps the answers', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${minted.truckId}`);
  await expect(page.getByTestId('batch-client-invoice-away')).toContainText(SECOND);

  await page.getByTestId('depart-batch').click();
  const panel = page.getByTestId('depart-questions');
  await expect(panel).toHaveAttribute('data-step', 'invoices');
  await expect(page.getByTestId('depart-invoice')).toHaveCount(1);
  await expect(page.getByTestId('depart-invoice-away')).toContainText(SECOND);
  const next = page.getByTestId('depart-questions-next');
  await expect(next).toBeDisabled();
  await page.getByTestId('depart-invoice-yes').click();
  await fitsTheScreen(page);
  await next.click();
  await expect(panel).toHaveAttribute('data-step', 'refund');
  await expect(next).toBeDisabled();
  await page.getByTestId('depart-refund-no').click();
  await next.click();

  // The refund's own hold (0169) still stands: the reason goes with the same answers.
  await expect(page.getByTestId('depart-tax-refund-held')).toBeVisible();
  await page.locator('#tax-refund-pass-reason').fill('sinov sababi');
  await page.getByTestId('depart-tax-refund-pass').click();
  await expect(page.getByTestId('depart-batch')).toHaveCount(0);

  await page.goto(`/batches/${minted.truckId}/lenta`);
  const line = (key: string) => page.locator(`[data-testid="lenta-line"][data-key="${key}"]`);
  await expect(line('departInvoiceYes')).toContainText(run.marker);
  await expect(line('departInvoiceYes')).toContainText(SECOND);
  await expect(line('departRefundNo')).toContainText(run.marker);
  await expect(line('departRefundPassed')).toContainText('sinov sababi');
  await fitsTheScreen(page);
});

test('cleanup: the cargo, the truck and the invoice are gone', async () => {
  const sql = database();
  try {
    await sql`DELETE FROM attachments WHERE entity_type = 'client_invoice' AND entity_id = ${minted.receiptId}`;
    await sql`DELETE FROM box_movements WHERE box_id IN (SELECT id FROM boxes WHERE short_code LIKE ${`${run.marker}-%`})`;
    await sql`DELETE FROM boxes WHERE lot_id IN (SELECT id FROM receipt_lots WHERE receipt_id = ${second})`;
    await sql`DELETE FROM receipt_lots WHERE receipt_id = ${second}`;
    await sql`DELETE FROM receipts WHERE id = ${second}`;
    expect(await cleanup(sql, run)).toBe(0);
  } finally {
    await sql.end();
  }
});
