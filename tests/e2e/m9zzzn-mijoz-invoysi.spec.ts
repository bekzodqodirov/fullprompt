import { expect, test, type Page } from '@playwright/test';
import { cleanup, database, mint, newRun, type Minted } from './tax-refund-mashina-fixture';

/**
 * «Invoysni mijozning o'zi beradi» and the tarkib's Chinese name on a phone
 * (0155, the owner's items 5 and 8 of 2026-12-22; docs/TARKIB-XITOYCHA.md):
 *
 *  1. the logist marks a prixod riding a loading truck: the card says the
 *     invoice is not there yet, and so do the truck and its «Jo'natish»;
 *  2. the invoice uploaded on the PRIXOD appears among the truck's files, and
 *     the warning goes;
 *  3. a tarkib with its Chinese name is what the prixod, the stock table and
 *     the truck print — the warehouse's own word is gone from all three;
 *  4. a final TEST takes the file, the mark and the cargo away.
 */
const LOGIST = '+998900000003';
const PASSWORD = 'demo1234';
const run = newRun();
let minted: Minted;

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

test('mint: a prixod reserved on a truck loading at Yiwu', async () => {
  const sql = database();
  try {
    minted = await mint(sql, run);
  } finally {
    await sql.end();
  }
});

test('marked on the prixod: the card, the truck and «Jo‘natish» say the invoice is not there yet', async ({ page }) => {
  await login(page);
  await page.goto(`/receipts/${minted.receiptId}`);
  const cell = page.getByTestId('receipt-client-invoice');
  await expect(cell).toHaveAttribute('data-on', '0');
  await page.getByTestId('receipt-client-invoice-toggle').click();
  await expect(cell).toHaveAttribute('data-on', '1');
  await expect(page.getByTestId('receipt-client-invoice-missing')).toBeVisible();
  await fitsTheScreen(page);

  await page.goto(`/batches/${minted.truckId}`);
  const warning = page.getByTestId('batch-client-invoice-missing');
  await expect(warning).toContainText(run.marker);
  await fitsTheScreen(page);
  const sentence = (await warning.innerText()).trim();
  let asked = '';
  page.once('dialog', async (dialog) => {
    asked = dialog.message();
    await dialog.dismiss();
  });
  await page.getByTestId('depart-batch').click();
  await expect.poll(() => asked).toContain(sentence);
});

test('the invoice uploaded on the prixod is among the truck’s files, and the warning goes', async ({ page }) => {
  await login(page);
  await page.goto(`/receipts/${minted.receiptId}`);
  const cell = page.getByTestId('receipt-client-invoice');
  await cell.locator('input[type="file"]').setInputFiles({
    name: `client-invoice-${run.marker}.pdf`,
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%%EOF'),
  });
  await expect(cell.getByTitle(`client-invoice-${run.marker}.pdf`)).toBeVisible();
  await expect(page.getByTestId('receipt-client-invoice-missing')).toHaveCount(0);

  await page.goto(`/batches/${minted.truckId}/tnved`);
  const row = page.getByTestId('truck-client-invoice');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(run.marker);
  const link = row.getByRole('link', { name: `client-invoice-${run.marker}.pdf` });
  const served = await page.request.get((await link.getAttribute('href'))!);
  expect(served.status()).toBe(200);
  await expect(page.getByTestId('batch-client-invoice-missing')).toHaveCount(0);
  await fitsTheScreen(page);

  // …and in «Lenta», where the truck's papers are kept together (docs/PARTIYA-LENTA.md).
  await page.goto(`/batches/${minted.truckId}/lenta`);
  await expect(
    page.getByTestId('lenta-files').getByTestId('truck-client-invoice').getByRole('link', { name: `client-invoice-${run.marker}.pdf` }),
  ).toBeVisible();
  await fitsTheScreen(page);
});

test('a tarkib’s own two names stand where the warehouse’s word was', async ({ page }) => {
  const sql = database();
  try {
    await sql`
      WITH lot AS (SELECT l.id, r.created_by FROM receipt_lots l JOIN receipts r ON r.id = l.receipt_id WHERE r.id = ${minted.receiptId}),
           head AS (INSERT INTO lot_compositions (lot_id, seen_box_count, saved_by) SELECT id, 3, created_by FROM lot RETURNING lot_id)
      INSERT INTO lot_composition_lines (lot_id, seq, name, cartons, weight_kg, volume_m3, name_zh, name_zh_source)
      SELECT head.lot_id, v.seq, v.name, v.cartons, v.kg, v.m3, v.zh, 'ai'
        FROM head, (VALUES (1, 'Клавиатура', 2, 20.000, 0.1000, '键盘'), (2, 'Мышь', 1, 10.000, 0.0500, '鼠标')) AS v(seq, name, cartons, kg, m3, zh)`;
  } finally {
    await sql.end();
  }
  await login(page);
  await page.goto(`/receipts/${minted.receiptId}`);
  await expect(page.getByTestId('lot-name')).toHaveText('键盘 (Клавиатура +1)');
  await expect(page.getByTestId('lot-tarkib')).toContainText('鼠标 (Мышь)');
  for (const path of [`/stock?q=${run.marker}`, `/batches/${minted.truckId}`]) {
    await page.goto(path);
    await expect(page.locator('main')).toContainText('键盘');
    await expect(page.locator('main')).not.toContainText(run.lotName);
  }
});

test('cleanup: the file, the mark and the cargo are gone', async () => {
  const sql = database();
  try {
    await sql`DELETE FROM attachments WHERE entity_type = 'client_invoice' AND entity_id = ${minted.receiptId}`;
    await sql`DELETE FROM lot_compositions WHERE lot_id IN (SELECT id FROM receipt_lots WHERE receipt_id = ${minted.receiptId})`;
    expect(await cleanup(sql, run)).toBe(0);
  } finally {
    await sql.end();
  }
});
