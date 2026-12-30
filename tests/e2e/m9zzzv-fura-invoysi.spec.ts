import { writeFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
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
let made: { truckId: string; receiptId: string; longTruckId: string };

test.describe.configure({ mode: 'serial' });

async function login(page: Page) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(LOGIST);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

/** A phone shows a row's boxes once it is opened; one row is open at a time. */
const openRow = async (row: Locator) => {
  if ((await row.getAttribute('data-open')) !== 'true') await row.getByTestId('invoice-open').click();
  await expect(row.getByTestId('invoice-row-detail')).toBeVisible();
};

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
  const tarkib = page.getByTestId('lot-tarkib').first();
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

  // Closed, a row says its figures in one line and holds its boxes back.
  await expect(mouse.getByTestId('invoice-row-short')).toContainText('200 шт');
  await expect(mouse.getByTestId('invoice-quantity')).toBeHidden();
  await openRow(mouse);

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
  await page.getByTestId('invoice-customs-open').click();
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
  for (const col of [sheet.cols.marks, refAt, refAt + 1, refAt + 2]) expect(sheet.sheet.getColumn(col).hidden).toBe(true);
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
  await openRow(other);
  await other.getByTestId('invoice-places').fill('2');
  await openRow(mouse);
  await expect(other.getByTestId('invoice-row-detail')).toHaveCount(0);
  await mouse.getByTestId('invoice-places').fill('3');
  await page.getByTestId('invoice-tare-open').click();
  const gross = Number(await other.getByTestId('invoice-brutto').inputValue());
  await page.getByTestId('invoice-tare-apply').click();
  await expect(other.getByTestId('invoice-netto')).toHaveValue(String(gross - 2));
  // The mouse's netto (40 of 42) was typed by a person: left alone until asked for by name.
  await expect(mouse.getByTestId('invoice-netto')).toHaveValue('40');
  await page.getByTestId('invoice-tare-typed').click();
  await expect(mouse.getByTestId('invoice-netto')).toHaveValue('39');

  await openRow(other);
  await other.getByTestId('invoice-fold-open').click();
  // Every candidate says its code, cubic metres and kilos.
  const option = other.getByTestId('invoice-fold-option');
  await expect(option).toHaveCount(1);
  await expect(option).toContainText(run.code);
  await expect(option).toContainText('0.5');
  await expect(option).toContainText('42');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/invoys-pick-360.png`, fullPage: true });
  await option.click();
  await expect(other.getByTestId('invoice-fold')).toContainText('№');
  await openRow(mouse);
  await expect(mouse.getByTestId('invoice-guests')).toContainText(String(gross + 42));
  // A host cannot itself be put inside another.
  await expect(mouse.getByTestId('invoice-fold-open')).toHaveCount(0);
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
  const file = await (await page.request.get(`/api/batches/${made.truckId}/invoice`)).body();
  if (process.env.SHOTS) writeFileSync(`${process.env.SHOTS}/fold.xlsx`, file);
  const sheet = await readInvoiceSheet(file);
  expect(sheet.rows[0]).toMatchObject({ code: run.code, places: 5, netto: 39 + gross - 2, brutto: gross + 42 });
  // One row, and the other good written out whole in the column beside the red sticker.
  expect(sheet.rows).toHaveLength(1);
  const added = sheet.sheet.getRow(sheet.rows[0]!.row).getCell(sheet.cols.marks + 1);
  expect(String(added.value)).toContain(`Клавиатура ${run.marker}: 100 шт`);
  expect(sheet.sheet.getColumn(sheet.cols.marks + 1).hidden).toBeFalsy();
  await openRow(other);
  await other.getByTestId('invoice-unfold').click();
  await expect(other.getByTestId('invoice-fold')).toHaveCount(0);
});

test('back to the system’s invoice', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${made.truckId}/tnved/invoys`);
  page.on('dialog', (dialog) => void dialog.accept());
  await page.getByTestId('invoice-reset').click();
  await expect(page.getByTestId('invoice-saved')).toHaveCount(0);
  await expect(page.getByTestId('invoice-price').first()).toHaveValue('');
});

test('thirty goods: a table of short rows, one opened at a time, found by what they lack', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${made.longTruckId}/tnved/invoys`);
  const rows = page.getByTestId('invoice-row');
  await expect(rows).toHaveCount(30);
  await fits(page);
  const shot = async (name: string, fullPage = false) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage });
  };
  await shot('long-360');
  const small = await rows.evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().height)));
  expect(small).toBeLessThan(120);

  await page.setViewportSize({ width: 1280, height: 900 });
  const tall = await rows.evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().height)));
  expect(tall).toBeLessThan(76);
  await fits(page);
  await shot('long-1280', true);
  // The boxes stand open in the table; Enter goes down the column.
  await rows.nth(0).getByTestId('invoice-netto').fill('19');
  await rows.nth(0).getByTestId('invoice-netto').press('Enter');
  await expect(rows.nth(1).getByTestId('invoice-netto')).toBeFocused();

  await page.getByTestId('invoice-filter-noCode').click();
  await expect(rows).toHaveCount(2);
  await page.getByTestId('invoice-filter-all').click();
  await page.getByTestId('invoice-find-text').fill('Товар C7');
  await expect(rows).toHaveCount(1);
  await page.getByTestId('invoice-find-text').fill('');

  // Opening the next one leaves it where the last one stood.
  await rows.nth(9).getByTestId('invoice-open').click();
  const before = await rows.nth(9).evaluate((el) => el.getBoundingClientRect().top);
  await rows.nth(9).getByTestId('invoice-next').click();
  await expect(rows.nth(10)).toHaveAttribute('data-open', 'true');
  await expect(page.getByTestId('invoice-row-detail')).toHaveCount(1);
  expect(Math.abs((await rows.nth(10).evaluate((el) => el.getBoundingClientRect().top)) - before)).toBeLessThan(3);

  // One code's goods lead the list of places to put it.
  const source = rows.filter({ has: page.locator(`input[value="${run.code}"]`) }).first();
  await source.getByTestId('invoice-open').click();
  await source.getByTestId('invoice-fold-open').click();
  const options = source.getByTestId('invoice-fold-option');
  await expect(options).toHaveCount(29);
  await expect(options.first()).toContainText(run.code);
  await shot('long-fold-1280');
  await options.first().click();
  await expect(page.getByTestId('invoice-filter-folded')).toBeVisible();
  await shot('long-open-1280');
  await fits(page);
});

test('cleanup: nothing of this spec is left', async () => {
  const sql = database();
  try {
    expect(await cleanup(sql, run)).toBe(0);
  } finally {
    await sql.end();
  }
});
