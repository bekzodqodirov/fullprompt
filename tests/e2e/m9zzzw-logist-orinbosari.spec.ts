import 'dotenv/config';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';

/** The logist's stand-in (0185): set for today he has the role, stopped he has not. Leaves the demo VED as he was. */
test('a VED stands in for the logist and gives the work back', async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  const holds = async () =>
    (await sql`SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id JOIN users u ON u.id = ur.user_id
                WHERE u.phone = '+998900000004' AND r.code = 'logist'`).length > 0;
  const [ved] = await sql`SELECT id FROM users WHERE phone = '+998900000004'`;
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill('+998900000001');
  await page.locator('input[name="password"]').fill('demo1234');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
  await page.goto('/savollar/ved');
  const card = page.getByTestId('logist-deputy');
  await card.getByTestId('deputy-who').selectOption(ved!.id as string);
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await card.getByTestId('deputy-save').click();
  await expect(card.getByTestId('deputy-now')).toBeVisible();
  expect(await holds()).toBe(true);
  await card.getByTestId('deputy-stop').click();
  await expect(card.getByTestId('deputy-save')).toBeVisible();
  expect(await holds()).toBe(false);
  await sql`DELETE FROM logist_deputies WHERE user_id = ${ved!.id}`;
  await sql.end();
});
