import { expect, test, type Page } from '@playwright/test';
import { DOC } from '../../src/modules/wms/documents/labels';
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
  const refAt = (sheet.sheet.getRow(sheet.headRow).values as unknown[]).indexOf(DOC.customsRef);
  for (const col of [refAt - 1, refAt, refAt + 1, refAt + 2]) expect(sheet.sheet.getColumn(col).hidden).toBe(true);
  expect(sheet.sheet.getRow(printed.row).getCell(refAt).value).toBe(`08004/${run.marker}/0005365 · № 2`);

  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/invoys-360-saved.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: `${process.env.SHOTS}/invoys-1280.png`, fullPage: true });
    await page.setViewportSize({ width: 360, height: 800 });
  }
  await page.goto(`/batches/${made.truckId}/tnved`);
  await expect(page.getByTestId('invoice-edited')).toBeVisible();
});

test('the packing comes off by the button, a light good goes inside another, and the AI says when it is not there', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${made.truckId}/tnved/invoys`);
  const rows = page.getByTestId('invoice-row');
  const mouse = rows.filter({ has: page.locator(`input[value="${run.code}"]`) });
  const other = rows.filter({ hasNot: page.locator(`input[value="${run.code}"]`) });
  await other.getByTestId('invoice-places').fill('2');
  await mouse.getByTestId('invoice-places').fill('3');
  const gross = Number(await other.getByTestId('invoice-brutto').inputValue());
  await page.getByTestId('invoice-tare-apply').click();
  await expect(other.getByTestId('invoice-netto')).toHaveValue(String(gross - 2));
  // The mouse's netto (40 of 42) was typed by a person: left alone until asked for by name.
  await expect(mouse.getByTestId('invoice-netto')).toHaveValue('40');
  await page.getByTestId('invoice-tare-typed').click();
  await expect(mouse.getByTestId('invoice-netto')).toHaveValue('39');

  await other.getByTestId('invoice-fold-pick').selectOption({ index: 1 });
  await expect(other.getByTestId('invoice-fold')).toContainText('№');
  await expect(mouse.getByTestId('invoice-guests')).toContainText(String(gross + 42));
  // A host cannot itself be put inside another.
  await expect(mouse.getByTestId('invoice-fold')).toHaveCount(0);
  await fits(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/invoys-fold-360.png`, fullPage: true });

  // No key on this server: a sentence, and nothing typed is lost.
  await mouse.getByTestId('invoice-ai').click();
  await mouse.getByTestId('invoice-ai-ask').click();
  await expect(mouse.getByTestId('invoice-ai-error')).toBeVisible();
  await expect(mouse.getByTestId('invoice-netto')).toHaveValue('39');
  await fits(page);

  await page.getByTestId('invoice-save').click();
  await expect(page.getByTestId('invoice-xlsx')).toBeVisible();
  await expect(page.getByTestId('invoice-guests')).toBeVisible();
  const sheet = await readInvoiceSheet(await (await page.request.get(`/api/batches/${made.truckId}/invoice`)).body());
  expect(sheet.rows[0]).toMatchObject({ code: run.code, places: 5, netto: 39, brutto: gross + 42 });
  expect(sheet.rows[1]!.places).toBe('(в поз. 1) / (in item 1)');
  await page.getByTestId('invoice-unfold').click();
  await expect(page.getByTestId('invoice-guests')).toHaveCount(0);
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
