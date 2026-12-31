import { expect, test, type Page } from '@playwright/test';
import { cleanTaxRefund, mintTaxRefund, taxRefundOf, type TaxRefundRun } from './tax-refund-fixture';

/**
 * «🧾 Tax refund» on the screens (0153, his 1b 2b; docs/TAX-REFUND-BITIMSIZ.md
 * §J3, §J4, §J12) — the parts only a browser can show, on a PHONE:
 *
 *  1. the prixod's OWN seller (the client's manager) ticks it on the card's
 *     ties; the cell's chip and the History say so;
 *  2. the warehouse (his 2b: «skladchi qo'ymaydi») is drawn no cell — a
 *     header chip instead;
 *  3. /stock's door `?tr=1` keeps the row and draws the chip beside the code,
 *     the 🔍 press keeps the filter, and /receipts wears the chip; the page
 *     fits a 360 px screen in Russian (the default locale);
 *  4. a final TEST: the owner unticks, then the spec's own prixod and client
 *     are removed (configuration or not, the mark is cleaned in a TEST, never
 *     in an `afterAll` — round 57).
 *
 * WIDTH is read in ONE evaluate from `documentElement` — never `innerWidth`,
 * which grows with Chrome's zoom-out under emulation (#1241).
 */

const OWNER = '+998900000001';
const SELLER = '+998900000009';
const YW_MANAGER = '+998900000005';
const PASSWORD = 'demo1234';
const RUN: TaxRefundRun = { prefix: `TX${String(Date.now()).slice(-6)}` };
let receiptId = '';

test.describe.configure({ mode: 'serial' });

async function login(page: Page, phone: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(phone);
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

test('mint: its own client, managed by the demo seller, and one prixod on Yiwu’s shelf', async () => {
  ({ receiptId } = await mintTaxRefund(RUN));
  expect(receiptId).not.toBe('');
});

test('the prixod’s own seller ticks it on the card — the cell says so, and the History', async ({ page }) => {
  await login(page, SELLER);
  await page.goto(`/receipts/${receiptId}`);
  // Nobody has asked yet, and the card says exactly that — not «yo'q» (0180).
  await expect(page.getByTestId('question-unasked-tax')).toBeVisible();
  const cell = page.getByTestId('receipt-tax-refund');
  await expect(cell).toHaveCount(0);
  // No truck carries it, so no papers to warn about.
  await expect(page.getByTestId('receipt-tax-refund-papers')).toHaveCount(0);
  await page.getByTestId('question-tax-yes').click();
  await expect(cell).toHaveAttribute('data-on', '1');
  await expect(page.getByTestId('question-unasked-tax')).toHaveCount(0);
  await expect(page.getByTestId('receipt-tax-refund-chip')).toBeVisible();
  // The cell IS the chip for its holder: never a second one in the header.
  await expect(page.getByTestId('receipt-tr-chip')).toHaveCount(0);
  expect(await taxRefundOf(receiptId)).toBe(true);
  await expect(page.getByTestId('receipt-history')).toContainText('🧾');
});

test('the warehouse is drawn no cell — a header chip says it is ticked', async ({ page }) => {
  await login(page, YW_MANAGER);
  await page.goto(`/receipts/${receiptId}`);
  await expect(page.getByTestId('receipt-summary')).toBeVisible();
  await expect(page.getByTestId('receipt-tax-refund')).toHaveCount(0);
  await expect(page.getByTestId('receipt-tr-chip')).toBeVisible();
});

test('/stock keeps the marked row under its door, beside the code; /receipts wears the chip; 360 px in Russian', async ({
  page,
}) => {
  await login(page, OWNER);
  await page.goto(`/stock?q=${RUN.prefix}&tr=1`);
  const door = page.getByTestId('stock-tr-filter');
  await expect(door).toHaveAttribute('aria-current', 'true');
  const chip = page.getByTestId('stock-tr-chip');
  await expect(chip).toHaveCount(1);
  await expect(page.locator('tbody tr').filter({ hasText: `${RUN.prefix}-A` })).toHaveCount(1);
  await fitsTheScreen(page);
  // The 🔍 press keeps the filter (#171): the hidden input carries it.
  await page.locator('input[name="q"]').fill(RUN.prefix);
  await page.getByRole('button', { name: '🔍' }).click();
  await expect(page).toHaveURL(/[?&]tr=1/);
  await expect(page.getByTestId('stock-tr-filter')).toHaveAttribute('aria-current', 'true');
  // The door is a toggle: pressed again, the filter goes and the row stays.
  await page.getByTestId('stock-tr-filter').click();
  await expect(page).not.toHaveURL(/[?&]tr=1/);
  await expect(page.getByTestId('stock-tr-chip')).toHaveCount(1);

  await page.goto('/receipts');
  const row = page.locator(`a[href="/receipts/${receiptId}"]`);
  await expect(row.getByTestId('receipts-tr-chip')).toBeVisible();
  await fitsTheScreen(page);
});

test('cleanup: the owner unticks on the card, then the prixod and its client are gone', async ({ page }) => {
  await login(page, OWNER);
  await page.goto(`/receipts/${receiptId}`);
  // No China-leaving truck carries it, so no confirmation — accepted all the same, never dismissed.
  page.on('dialog', (dialog) => void dialog.accept());
  const cell = page.getByTestId('receipt-tax-refund');
  await expect(cell).toHaveAttribute('data-on', '1');
  await page.getByTestId('question-tax-no').click();
  await expect(cell).toHaveCount(0);
  await expect(page.getByTestId('question-tax-no')).toHaveAttribute('aria-pressed', 'true');
  expect(await taxRefundOf(receiptId)).toBe(false);
  expect(await cleanTaxRefund(RUN)).toBe(0);
});
