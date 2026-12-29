import { expect, test, type Page } from '@playwright/test';
import { readInvoiceSheet } from '../fixtures/invoice-sheet';
import { cleanup, database, mint, newRun } from './fura-invoysi-fixture';

/**
 * «Invoysni tahrirlash» (docs/FURA-INVOYSI.md), walked on a phone by the
 * logist: a picture on a tarkib good, the invoice's rows from the tarkib, a
 * reference from «Baza» only once the value is typed, the save, the Excel.
 */
const LOGIST = '+998900000003';
const PASSWORD = 'demo1234';
const run = newRun();
let made: { truckId: string; receiptId: string };

test.describe.configure({ mode: 'serial' });

async function login(page: Page) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(LOGIST);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test.beforeAll(async () => {
  const sql = database();
  try {
    made = await mint(sql, run);
  } finally {
    await sql.end();
  }
});

test('a tarkib good takes its own picture', async ({ page }) => {
  await login(page);
  await page.goto(`/receipts/${made.receiptId}`);
  const tarkib = page.getByTestId('lot-tarkib');
  await tarkib.locator('summary').first().click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await tarkib.getByTestId('good-photo-input').first().setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
  await expect(tarkib.getByTestId('good-photo')).toHaveCount(1);
  // The other good still offers its own, optional.
  await expect(tarkib.getByTestId('good-photo-input')).toHaveCount(1);
  await fits(page);
});

test('the invoice is corrected, a reference is taken from the base, and the Excel follows', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${made.truckId}/tnved`);
  await page.getByTestId('invoice-edit').click();
  await expect(page).toHaveURL(new RegExp(`/batches/${made.truckId}/tnved/invoys$`));
  const rows = page.getByTestId('invoice-row');
  await expect(rows).toHaveCount(2);
  const mouse = rows.filter({ has: page.locator(`input[value="${run.code}"]`) });
  await expect(mouse.getByTestId('invoice-photo')).toHaveCount(1);
  await expect(mouse.getByTestId('invoice-quantity')).toHaveValue('200');

  // No value yet: the base asks for it and lists nothing.
  await mouse.getByTestId('invoice-base').click();
  await expect(mouse.getByTestId('invoice-base-need')).toBeVisible();
  await expect(mouse.getByTestId('invoice-base-row')).toHaveCount(0);
  await mouse.getByTestId('invoice-base-value').fill('1,25');
  const offers = mouse.getByTestId('invoice-base-row');
  await expect(offers).toHaveCount(2);
  await expect(offers.first()).toContainText(`08004/${run.marker}/0005365 · № 2`);
  // The dearer one whose piece weighs like ours (0.2 kg) stands before the equal value of a 0.9 kg good.
  await expect(offers.first().getByTestId('invoice-base-index')).toContainText('0.21');
  await fits(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/invoys-360.png`, fullPage: true });
  await offers.first().getByRole('button').click();
  await expect(mouse.getByTestId('invoice-ref')).toContainText('🟢');

  // The value looked up by is not the invoice's price: that cell stays the person's.
  await expect(mouse.getByTestId('invoice-price')).toHaveValue('');
  await mouse.getByTestId('invoice-price').fill('1,25');
  // The payment stands on the reference's value ($1.30 × 200 = $260), and the total waits for the other row.
  await expect(mouse.getByTestId('invoice-row-customs')).toContainText('$260');
  await expect(page.getByTestId('invoice-customs-gaps')).toBeVisible();
  await fits(page);

  await mouse.getByTestId('invoice-brutto').fill('39');
  await page.getByTestId('invoice-save').click();
  await expect(page.getByTestId('invoice-refusal')).toBeVisible();
  // A refusal keeps what was typed.
  await expect(mouse.getByTestId('invoice-price')).toHaveValue('1,25');
  await mouse.getByTestId('invoice-brutto').fill('42');
  await page.getByTestId('invoice-save').click();
  await expect(page.getByTestId('invoice-saved')).toBeVisible();
  await expect(page.getByTestId('invoice-xlsx')).toBeVisible();

  const file = await page.request.get(`/api/batches/${made.truckId}/invoice`);
  const sheet = await readInvoiceSheet(await file.body());
  const printed = sheet.rows.find((r) => r.code === run.code)!;
  expect(printed).toMatchObject({ netto: 40, brutto: 42, quantity: 200 });
  const last = sheet.sheet.getRow(sheet.headRow).cellCount - 1;
  expect(sheet.sheet.getColumn(last).hidden).toBe(true);
  expect(sheet.sheet.getColumn(last + 1).hidden).toBe(true);
  expect(sheet.sheet.getRow(printed.row).getCell(last).value).toBe(`08004/${run.marker}/0005365 · № 2`);

  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/invoys-360-saved.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: `${process.env.SHOTS}/invoys-1280.png`, fullPage: true });
    await page.setViewportSize({ width: 360, height: 800 });
  }
  await page.goto(`/batches/${made.truckId}/tnved`);
  await expect(page.getByTestId('invoice-edited')).toBeVisible();
});

test('back to the system’s invoice', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${made.truckId}/tnved/invoys`);
  page.on('dialog', (dialog) => void dialog.accept());
  await page.getByTestId('invoice-reset').click();
  await expect(page.getByTestId('invoice-saved')).toHaveCount(0);
  await expect(page.getByTestId('invoice-price').first()).toHaveValue('');
});

test('cleanup: nothing of this spec is left', async () => {
  const sql = database();
  try {
    expect(await cleanup(sql, run)).toBe(0);
  } finally {
    await sql.end();
  }
});
