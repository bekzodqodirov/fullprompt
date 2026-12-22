import { expect, test } from '@playwright/test';

/**
 * The owner's home, the «Yuk» card (2026-12-22): only the cargo standing in
 * China and not on a truck, in cubes and kilos. The numbers are proven against
 * the database in dashboard.integration.test.ts; here — which warehouses are
 * drawn, where a line leads, and that a phone keeps its width.
 */
const OWNER = '+998900000001';
const PASSWORD = 'demo1234';

test('the home shows the cargo waiting in China, warehouse by warehouse', async ({ page }) => {
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(OWNER);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');

  const card = page.getByTestId('adm-yuk');
  await expect(card.getByTestId('adm-china-waiting')).toHaveText(/^[\d,.]+ m³[\d,]+ kg$/);

  // The specs before this one received cargo at YW; the Uzbek hubs are
  // /dashboard's business now.
  const lines = card.getByTestId('wh-fill-stock');
  const yiwu = lines.filter({ hasText: /^YW/ });
  await expect(yiwu).toHaveText(/m³ · [\d,]+ kg( · \d+%)?$/);
  await expect(lines.filter({ hasText: /^(TAS|AND)/ })).toHaveCount(0);

  const { doc, view } = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    view: document.documentElement.clientWidth,
  }));
  expect(doc).toBeLessThanOrEqual(view);

  await yiwu.click();
  await expect(page).toHaveURL(/\/stock\?wh=[0-9a-f-]{36}/);
});
