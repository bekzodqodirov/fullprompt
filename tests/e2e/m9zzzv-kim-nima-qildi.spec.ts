import { expect, test, type Page } from '@playwright/test';

/** «Kim nima qildi» (0184): the owner sees every person's day on a phone; a seller has no such door. Reads only. */
async function login(page: Page, phone: string) {
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(phone);
  await page.locator('input[name="password"]').fill('demo1234');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

test('the day’s table opens from the list, fits a phone, and walks back a day', async ({ page }) => {
  await login(page, '+998900000001');
  await page.goto('/savollar');
  await page.getByTestId('questions-day').click();
  await expect(page).toHaveURL(/\/savollar\/kun$/);
  await expect(page.getByTestId('day-ask')).toBeVisible();
  await expect(page.getByTestId('day-person').first()).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const today = await page.getByTestId('day-date').innerText();
  await page.getByRole('link', { name: 'Предыдущий день' }).click();
  await expect(page.getByTestId('day-date')).not.toHaveText(today);
});

test('a seller is sent back to the list', async ({ page }) => {
  await login(page, '+998900000009');
  await page.goto('/savollar/kun');
  await expect(page).not.toHaveURL(/kun/);
  await expect(page.getByTestId('questions-day')).toHaveCount(0);
});
