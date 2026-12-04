import { expect, test, type Page } from '@playwright/test';
import { cleanup, database, mint, newRun, type Minted } from './tax-refund-mashina-fixture';

/**
 * «🧾 Tax refund» on the truck card (the owner, 2026-12-03, his 3a / 4a:
 * «xtoydan chiqish oldi eslatada … Jo‘natishda yana so‘rasin»;
 * docs/TAX-REFUND-BITIMSIZ.md §J6):
 *
 *  1. a truck loading at Yiwu with a tax-refund prixod RESERVED on it (plan
 *     approved, nothing scanned) shows the amber line above the depart button
 *     and the «🧾 Tax refund» todo that opens the Bojxona tab — inside the
 *     phone's width, in Russian (the default locale, the widest words);
 *  2. «Jo‘natish» asks with the same sentence; dismissed, nothing departs.
 *
 * The mark, the truck and the prixod are the spec's own and are removed in a
 * final TEST, never in an afterAll (#183).
 */

const LOGIST = '+998900000003';
const PASSWORD = 'demo1234';

test.describe.configure({ mode: 'serial' });

const run = newRun();
let minted: Minted;

async function login(page: Page) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(LOGIST);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

test.beforeAll(async () => {
  const sql = database();
  try {
    minted = await mint(sql, run);
  } finally {
    await sql.end();
  }
});

test('the card names the reserved tax-refund prixod above the depart button, inside the phone', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${minted.truckId}`);
  const warning = page.getByTestId('batch-tax-refund');
  await expect(warning).toBeVisible();
  await expect(warning).toContainText(run.marker);
  await expect(warning).toContainText('1');
  const todo = page.getByTestId('batch-todo-tax-refund');
  await expect(todo).toBeVisible();
  await expect(todo).toHaveAttribute('href', `/batches/${minted.truckId}/tnved#hujjatlar`);
  await expect(page.getByTestId('depart-batch')).toBeVisible();

  // One frame: the warning sits above the depart button and inside the document's width.
  const box = await page.evaluate(() => {
    const w = document.querySelector('[data-testid="batch-tax-refund"]')!.getBoundingClientRect();
    const d = document.querySelector('[data-testid="depart-batch"]')!.getBoundingClientRect();
    return {
      warnBottom: w.bottom,
      warnRight: w.right,
      departTop: d.top,
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    };
  });
  expect(box.warnBottom).toBeLessThanOrEqual(box.departTop);
  expect(box.warnRight).toBeLessThanOrEqual(box.client);
  expect(box.scroll).toBeLessThanOrEqual(box.client);
});

test('«Jo‘natish» asks the same sentence again; dismissed, the truck stays', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${minted.truckId}`);
  const sentence = (await page.getByTestId('batch-tax-refund').innerText()).trim();
  let asked = '';
  page.once('dialog', async (dialog) => {
    asked = dialog.message();
    await dialog.dismiss();
  });
  await page.getByTestId('depart-batch').click();
  await expect.poll(() => asked).not.toBe('');
  expect(asked).toContain(sentence);
  await expect(page.getByTestId('batch-status')).toBeVisible();
  const sql = database();
  try {
    const [row] = await sql<{ status: string }[]>`SELECT status FROM batches WHERE id = ${minted.truckId}`;
    expect(row!.status).toBe('loading');
  } finally {
    await sql.end();
  }
});

test('cleanup: the spec’s truck, prixod, mark and client are gone', async () => {
  const sql = database();
  try {
    expect(await cleanup(sql, run)).toBe(0);
  } finally {
    await sql.end();
  }
});
