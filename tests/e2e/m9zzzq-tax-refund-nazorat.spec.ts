import { expect, test, type Page } from '@playwright/test';
import { cleanup, database, mint, newRun, type Minted } from './tax-refund-mashina-fixture';

/**
 * Tax refund nazorati (the owner, 2026-12-25; docs/TAX-REFUND-NAZORATI.md) as the logist presses it, on a phone in
 * Russian: a truck Yiwu → Kashgar loaded with a marked prixod nobody opened a group for is HELD at «Jo‘natish»; the
 * list attaches it to its factory's group with a typed agent; the prixod card shows the same stage; the truck asks
 * nothing more. The truck never departs here — its row is the fixture's to remove. The factory and the agent are the
 * spec's own and go in the final TEST (#183).
 */
const LOGIST = '+998900000003';
const PASSWORD = 'demo1234';
test.describe.configure({ mode: 'serial' });

const run = newRun();
const factory = `Zavod ${run.marker}`;
const agent = `Agent ${run.marker}`;
let minted: Minted;

async function login(page: Page) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(LOGIST);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.beforeAll(async () => {
  const sql = database();
  try {
    minted = await mint(sql, run);
    // Scanned aboard: the departure asks about LOADED cartons.
    await sql`UPDATE boxes SET status = 'loading' WHERE current_batch_id = ${minted.truckId}`;
  } finally {
    await sql.end();
  }
});

test('«Jo‘natish» is refused, names the prixod, and offers the logist a reason', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${minted.truckId}`);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByTestId('depart-batch').click();
  const held = page.getByTestId('depart-tax-refund-held');
  await expect(held).toBeVisible();
  await expect(held).toContainText(run.marker);
  // No reason typed — no way past.
  await expect(page.getByTestId('depart-tax-refund-pass')).toBeDisabled();
  expect(await fits(page)).toBe(true);
  await page.reload();
  await expect(page.getByTestId('depart-batch')).toBeVisible();
});

test('the list: attached to the factory’s group with the agent in one press, then the papers', async ({ page }) => {
  await login(page);
  await page.goto(`/tax-refund?q=${run.marker}`);
  const row = page.getByTestId('tax-refund-row');
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId('tax-refund-track')).toHaveAttribute('data-face', 'none');
  await row.getByTestId('track-place').click();
  await row.getByTestId('track-factory').selectOption('new');
  await row.getByTestId('track-factory-name').fill(factory);
  await row.getByTestId('track-agent').selectOption('new');
  await row.getByTestId('track-agent-name').fill(agent);
  expect(await fits(page)).toBe(true);
  await row.getByTestId('track-save').click();
  await expect(row.getByTestId('tax-refund-track')).toHaveAttribute('data-face', 'agent');
  await expect(row).toContainText(`GSR · ${factory} · 退税`);
  await expect(row).toContainText(agent);
  await row.getByTestId('track-next').click();
  await expect(row.getByTestId('tax-refund-track')).toHaveAttribute('data-face', 'papers');
  expect(await fits(page)).toBe(true);
});

test('the prixod card carries the same stage, and takes it back a step', async ({ page }) => {
  await login(page);
  await page.goto(`/receipts/${minted.receiptId}`);
  const cell = page.getByTestId('receipt-tax-refund-track');
  await expect(cell.getByTestId('tax-refund-track')).toHaveAttribute('data-face', 'papers');
  await cell.getByTestId('track-back').click();
  await expect(cell.getByTestId('tax-refund-track')).toHaveAttribute('data-face', 'agent');
  expect(await fits(page)).toBe(true);
});

test('cleanup: nothing of the spec is left', async () => {
  const sql = database();
  try {
    expect(await cleanup(sql, run)).toBe(0);
    await sql`DELETE FROM tax_refund_agents WHERE name = ${agent}`;
    await sql`DELETE FROM factories WHERE name = ${factory}`;
  } finally {
    await sql.end();
  }
});
