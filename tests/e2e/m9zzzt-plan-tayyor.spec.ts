import { expect, test } from '@playwright/test';

/**
 * The plan says what a prixod still owes before «Tayyor» (docs/PRIXOD-TARTIBI.md), and is workable with a thumb: the box
 * to type in used to sit 360 px to the right of the phone's edge. Nothing is submitted, so nothing is left behind.
 */
test('an unready prixod is named on its row and beside the button; the count is on the phone’s screen', async ({ page }) => {
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill('+998900000003');
  await page.locator('input[name="password"]').fill('demo1234');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
  await page.goto('/plans/new');
  await page.getByTestId('plan-origin').selectOption({ label: 'YW' });
  const row = page.locator('#plan-stock-table tbody tr').filter({ has: page.getByTestId('not-ready') }).first();
  await expect(row).toBeVisible();
  await expect(page.getByTestId('plan-not-ready')).toHaveCount(0);

  const take = row.locator('input');
  const box = (await take.boundingBox())!;
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

  await take.fill('1');
  await expect(page.getByTestId('plan-not-ready')).toContainText('1');
  await take.fill('0');
  await expect(page.getByTestId('plan-not-ready')).toHaveCount(0);
});
