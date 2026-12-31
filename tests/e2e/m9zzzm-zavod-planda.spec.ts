import { expect, test, type Page } from '@playwright/test';
import { cleanup, database, mint, newRun } from './zavod-planda-fixture';

/**
 * Zavod reysi planda (the owner, 2026-12-22: «planga zavotdan kelayotgan
 * reylarni qoshish imkoni ham kerak», his 2.1a-2.4a; docs/ZAVOD-PLANDA.md),
 * in the browser: a trip that has not even set off is ticked whole, its
 * unknown weight is said and never counted as 0, the approved truck waits for
 * it on its card, the loading screen and the board, and the next plan sees it
 * taken. Receiving it is `plan-factory.integration.test.ts`'s.
 */

const OWNER = '+998900000001';
const PASSWORD = 'demo1234';

test.describe.configure({ mode: 'serial' });

const run = newRun();
let planUrl = '';

async function login(page: Page) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(OWNER);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

async function openEditorAtYiwu(page: Page) {
  await page.goto('/plans/new');
  const origin = page.getByTestId('plan-origin');
  const yw = await origin.locator('option', { hasText: /^YW$/ }).getAttribute('value');
  await origin.selectOption(yw!);
  await page.getByTestId('plan-dest').selectOption({ label: 'GZ' });
  const trip = page.getByTestId('plan-factory-trip').filter({ hasText: run.trip });
  await expect(trip).toBeVisible();
  return trip;
}

async function fits(page: Page) {
  const [width, view] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  expect(width).toBeLessThanOrEqual(view!);
}

test.beforeAll(async () => {
  const sql = database();
  try {
    await mint(sql, run);
  } finally {
    await sql.end();
  }
});

test('the whole trip is one tick; what the factory did not say is said', async ({ page }) => {
  await login(page);
  const trip = await openEditorAtYiwu(page);
  await expect(trip).toContainText(run.plate);
  await expect(trip).toContainText(run.factory);
  // Not set off yet, and offered all the same (2.2a).
  await expect(trip.getByTestId('plan-factory-state')).toBeVisible();
  await expect(trip.getByTestId('plan-factory-load')).toHaveCount(2);
  await expect(trip.getByTestId('factory-unknown')).toHaveCount(1);

  await trip.getByTestId('plan-factory-whole').check();
  for (const pick of await trip.getByTestId('plan-factory-pick').all()) await expect(pick).toBeChecked();
  await expect(page.getByTestId('plan-total-factory')).toContainText('21');
  await expect(page.getByTestId('plan-total-unknown')).toBeVisible();
  await fits(page);

  await page.getByTestId('submit-plan').click();
  await expect(page).toHaveURL(/\/plans\/[0-9a-f-]{36}$/);
  planUrl = page.url();
  const loads = page.getByTestId('plan-factory-load');
  await expect(loads).toHaveCount(2);
  await expect(loads.filter({ hasText: run.marker })).toHaveAttribute('data-status', 'offered');
  await expect(loads.filter({ hasText: run.marking })).toContainText('Maniken');
  await expect(page.getByTestId('plan-total-unknown')).toBeVisible();
  await fits(page);
});

test('approved: the plan, the truck’s card, the loading screen and the board all wait for it', async ({ page }) => {
  await login(page);
  await page.goto(planUrl);
  await page.getByTestId('verdict-approve').click();
  await expect(page).toHaveURL(/\/batches\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  const truckUrl = page.url();
  const owed = page.getByTestId('batch-factory-owed');
  await expect(owed).toContainText(run.marker);
  await expect(owed).toContainText('14');
  await expect(owed).toContainText(run.trip);
  await fits(page);

  await page.goto(`${truckUrl}/load`);
  await expect(page.getByTestId('factory-owed')).toContainText(run.marking);
  await fits(page);

  await page.goto(planUrl);
  await expect(page.getByTestId('plan-factory-load').first()).toHaveAttribute('data-status', 'owed');

  await page.goto('/batches');
  const card = page.getByTestId('batch-board-card').filter({ has: page.locator(`a[href="${new URL(truckUrl).pathname}"]`) });
  await expect(card.getByTestId('board-cargo')).toContainText('🏭');
});

test('the next plan sees it promised already', async ({ page }) => {
  await login(page);
  const trip = await openEditorAtYiwu(page);
  await expect(trip.getByTestId('plan-factory-taken')).toHaveCount(2);
  await expect(trip.getByTestId('plan-factory-whole')).toBeDisabled();
});

test('cleanup leaves nothing that carries the run', async () => {
  const sql = database();
  try {
    expect(await cleanup(sql, run)).toBe(0);
  } finally {
    await sql.end();
  }
});
