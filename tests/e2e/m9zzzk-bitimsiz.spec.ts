import 'dotenv/config';
import { expect, test, type Page } from '@playwright/test';
import { OWNER_PHONE, QUOTE, SELLER_PHONE, cleanupAll, database, mint, newRun, type Minted } from './bitimsiz-fixture';
import { login } from './prixod-xabari-landing';

/**
 * «Bitimsiz / hisobsiz yuk» (0153, his «sotuvchilarning skladga kelgan qaysi yuklariga
 * bitim biriktirmagan va bitim hisob-kitob orqali hisoblanganini ogohlantirib turadgan …
 * usha yerdan hisobga jonatish imkoni»; docs/TAX-REFUND-BITIMSIZ.md §J8): the seller's
 * list holds HIS cargo with its ❌ / ⚠️ and the «🧮» door, his home row counts it, the
 * office reads «Sotuvchisiz», and the prixod card's deal cell names the state — with no
 * figure anywhere (law 4). The server is the oracle; positions and widths are read in ONE
 * evaluate, in the default locale (ru).
 */

test.describe.configure({ mode: 'serial' });

const run = newRun();
let minted: Minted;

/** The document fits the viewport — measured on the document, never `innerWidth` (#1241). */
async function fits(page: Page): Promise<{ doc: number; view: number }> {
  return page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    view: document.documentElement.clientWidth,
  }));
}

test('mint the seller’s ❌ and ⚠️ prixods and nobody’s one', async () => {
  const sql = database();
  try {
    await cleanupAll(sql);
    minted = await mint(sql, run);
  } finally {
    await sql.end();
  }
});

test('the seller’s list: his two prixods, never nobody’s, each with «🧮» — and no figure in the page', async ({ page }) => {
  await login(page, SELLER_PHONE);
  const response = await page.goto('/my-clients/bitimsiz');
  expect(response?.status()).toBe(200);
  const mine = page.locator(`[data-testid="bitimsiz-row"][data-receipt^="${run.marker}"]`);
  await expect(mine).toHaveCount(2);
  const noDeal = page.locator(`[data-testid="bitimsiz-row"][data-receipt="${minted.noDeal.number}"]`);
  await expect(noDeal).toHaveAttribute('data-state', 'no_deal');
  await expect(noDeal.getByTestId('bitimsiz-hisob')).toHaveAttribute('href', `/receipts/${minted.noDeal.receiptId}/hisob?qayt=bitimsiz`);
  const typed = page.locator(`[data-testid="bitimsiz-row"][data-receipt="${minted.typed.number}"]`);
  await expect(typed).toHaveAttribute('data-state', 'no_calc');
  await expect(typed.getByTestId('bitimsiz-state')).toContainText(minted.typed.dealCode);
  await expect(typed.getByTestId('bitimsiz-hisob')).toBeVisible();
  await expect(page.locator(`[data-testid="bitimsiz-row"][data-receipt="${minted.nobody.number}"]`)).toHaveCount(0);
  // A hand-typed seller filter is ignored for him (#514): still his own.
  await page.goto(`/my-clients/bitimsiz?sotuvchi=none`);
  await expect(page.locator(`[data-testid="bitimsiz-row"][data-receipt^="${run.marker}"]`)).toHaveCount(2);
  expect(await page.content()).not.toContain(QUOTE);
  const { doc, view } = await fits(page);
  expect(doc, 'the list fits the viewport').toBeLessThanOrEqual(view);
});

test('his home row counts them and opens the list', async ({ page }) => {
  await login(page, SELLER_PHONE);
  const row = page.getByTestId('sales-flow-bitimsiz');
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('href', /\/my-clients\/bitimsiz/);
});

test('the office: «Sotuvchisiz» holds nobody’s prixod', async ({ page }) => {
  await login(page, OWNER_PHONE);
  const response = await page.goto('/my-clients/bitimsiz?sotuvchi=none');
  expect(response?.status()).toBe(200);
  await expect(page.locator(`[data-testid="bitimsiz-row"][data-receipt="${minted.nobody.number}"]`)).toHaveCount(1);
  await expect(page.locator(`[data-testid="bitimsiz-row"][data-receipt="${minted.noDeal.number}"]`)).toHaveCount(0);
});

test('the prixod card names the ⚠️ in the deal cell and offers «🧮», with no figure', async ({ page }) => {
  await login(page, SELLER_PHONE);
  await page.goto(`/receipts/${minted.typed.receiptId}`);
  const cell = page.getByTestId('receipt-deal-block');
  await expect(cell.getByTestId('receipt-deal-state')).toBeVisible();
  await expect(cell.getByTestId('receipt-deal-hisoblat')).toHaveAttribute('href', `/receipts/${minted.typed.receiptId}/hisob`);
  // The order the cell promises (G.H amended), read in ONE evaluate.
  const order = await page.evaluate(() => {
    const top = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect().top ?? null;
    return { pick: top('receipt-deal-pick'), state: top('receipt-deal-state'), hisob: top('receipt-deal-hisoblat') };
  });
  expect(order.state!).toBeGreaterThan(order.pick!);
  expect(order.hisob!).toBeGreaterThan(order.state!);
  expect(await page.content()).not.toContain(QUOTE);
  const { doc, view } = await fits(page);
  expect(doc, 'the card fits the viewport').toBeLessThanOrEqual(view);
});

test('cleanup: every row this spec minted is gone', async () => {
  const sql = database();
  try {
    await cleanupAll(sql);
    const left = await sql`SELECT 1 FROM clients WHERE client_code ~ '^BZ[0-9]{4}[MTN]$' AND name = 'Bitimsiz yuk ' || client_code`;
    expect(left).toHaveLength(0);
  } finally {
    await sql.end();
  }
});
