import { expect, test, type Page } from '@playwright/test';
import { cleanTaxRefund, mintTaxRefund, type TaxRefundRun } from './tax-refund-fixture';

/**
 * «Prixod savollari» on a PHONE (0180, docs/PRIXOD-TARTIBI.md): the seller
 * finds his prixod on the list, answers the four questions on its card, the
 * turn passes to the VED, the VED sends it back with a reason and the seller
 * sees it. The client is tied to the demo VED by the admin first — and untied
 * nowhere: the tie goes with its client in the cleanup TEST (CASCADE).
 */
const OWNER = '+998900000001';
const VED = '+998900000004';
const YW_MANAGER = '+998900000005';
const SELLER = '+998900000009';
const PASSWORD = 'demo1234';
const RUN: TaxRefundRun = { prefix: `SV${String(Date.now()).slice(-6)}` };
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

test('mint, and the admin ties the client to the demo VED', async ({ page }) => {
  ({ receiptId } = await mintTaxRefund(RUN));
  await login(page, OWNER);
  await page.goto(`/savollar/ved?q=${RUN.prefix}`);
  const row = page.getByTestId('client-ved-row');
  await expect(row).toHaveCount(1);
  await row.locator('select').selectOption({ label: 'VED Demo' });
  await expect(row.locator('option[value=""]')).toHaveCount(0);
  await fitsTheScreen(page);
});

test('the seller finds it under «Mening», answers four questions, and the turn is the VED’s', async ({ page }) => {
  await login(page, SELLER);
  await page.goto(`/savollar?q=${RUN.prefix}`);
  const row = page.getByTestId('questions-row');
  await expect(page.getByTestId('questions-tab-meniki')).toHaveClass(/chip-brand/);
  await expect(row).toHaveCount(1);
  await fitsTheScreen(page);
  await row.click();
  const panel = page.getByTestId('receipt-questions');
  await expect(panel).toHaveAttribute('data-unasked', '4');
  await page.getByTestId('question-customs-ours').click();
  await expect(panel).toHaveAttribute('data-unasked', '3');
  await page.getByTestId('question-tax-no').click();
  await expect(panel).toHaveAttribute('data-unasked', '2');
  await page.getByTestId('question-special-battery').click();
  await expect(panel).toHaveAttribute('data-unasked', '1');
  await page.getByTestId('question-goods').fill('Kurtka 200 dona');
  await page.getByTestId('question-goods-save').click();
  await expect(panel).toHaveAttribute('data-unasked', '0');
  await expect(page.getByTestId('receipt-turn')).toContainText('VED Demo');
  await expect(page.getByTestId('question-goods')).toHaveValue('Kurtka 200 dona');
  await fitsTheScreen(page);
  // It left his list: the turn is not his.
  await page.goto(`/savollar?holat=meniki&q=${RUN.prefix}`);
  await expect(page.getByTestId('questions-row')).toHaveCount(0);
});

test('the VED has it, sends it back with a reason, and the seller answers', async ({ page }) => {
  await login(page, VED);
  await page.goto(`/savollar?q=${RUN.prefix}`);
  await page.getByTestId('questions-row').click();
  await page.getByTestId('receipt-return').click();
  await page.getByTestId('receipt-return-reason').fill('Materiali yozilmagan');
  await page.getByTestId('receipt-return-send').click();
  await expect(page.getByTestId('receipt-returned')).toContainText('Materiali yozilmagan');

  await login(page, SELLER);
  await page.goto(`/savollar?q=${RUN.prefix}`);
  await expect(page.getByTestId('questions-row')).toContainText('Materiali yozilmagan');
  await page.getByTestId('questions-row').click();
  await page.getByTestId('receipt-fixed').click();
  await expect(page.getByTestId('receipt-returned')).toHaveCount(0);
  await expect(page.getByTestId('receipt-turn')).toContainText('VED Demo');
});

test('the client’s «batareya» is a paper already: the VED says who is getting it, then that it is here', async ({ page }) => {
  await login(page, VED);
  await page.goto(`/receipts/${receiptId}`);
  const papers = page.getByTestId('receipt-papers');
  await expect(papers).toHaveAttribute('data-open', '1');
  await expect(page.getByTestId('receipt-papers-codeless')).toBeVisible();
  const battery = page.getByTestId('receipt-paper');
  await expect(battery).toHaveAttribute('data-kind', 'X_BATT');
  await page.getByTestId('receipt-paper-wait').click();
  await page.getByTestId('receipt-paper-holder').selectOption('factory');
  await page.getByTestId('receipt-paper-save').click();
  await expect(page.getByTestId('receipt-paper-check')).toBeVisible();
  await expect(battery).toHaveAttribute('data-open', 'true');
  await fitsTheScreen(page);
  await page.getByTestId('receipt-paper-ready').click();
  await expect(battery).toHaveAttribute('data-open', 'false');
});

test('the warehouse is drawn no questions, and the list bounces it home', async ({ page }) => {
  await login(page, YW_MANAGER);
  await page.goto(`/receipts/${receiptId}`);
  await expect(page.getByTestId('receipt-summary')).toBeVisible();
  await expect(page.getByTestId('receipt-questions')).toHaveCount(0);
  await page.goto('/savollar');
  await expect(page).toHaveURL('/');
});

test('cleanup: the prixod, its answers and its client are gone', async () => {
  expect(await cleanTaxRefund(RUN)).toBe(0);
});
