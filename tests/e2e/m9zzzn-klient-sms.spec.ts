import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * The client's SMS (0178) at 360 px: the owner's page, the client card's button, and — with no key on this server — a
 * refusal in words at each of them, nothing sent anywhere. The settings row is put back by a final test (#183).
 */
const OWNER = '+998900000001';
test.describe.configure({ mode: 'serial' });

const database = () => postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

async function login(page: Page) {
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(OWNER);
  await page.locator('input[name="password"]').fill('demo1234');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

async function fits(page: Page) {
  const [doc, view] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(doc).toBeLessThanOrEqual(view!);
}

test('the page: the texts are saved, and the switch refuses without a key', async ({ page }) => {
  await login(page);
  await page.goto('/admin');
  await page.locator('main a[href="/admin/sms"]').click();
  await expect(page.getByTestId('sms-state')).toContainText('DEVSMS_API_KEY');
  await expect(page.getByTestId('sms-text')).toHaveValue(/GSR LOGISTICS: .*\{code\}.*start=mijoz/);
  await page.getByTestId('sms-text').fill('Kodingiz tayyor');
  await page.getByTestId('sms-save').click();
  await expect(page.getByTestId('sms-saved')).toContainText('{code}');
  await page.getByTestId('sms-text').fill('GSR: kodingiz {code}');
  await page.getByTestId('sms-save').click();
  await expect(page.getByTestId('sms-saved')).toContainText('✅');
  await page.getByTestId('sms-on').check();
  await page.getByTestId('sms-save').click();
  await expect(page.getByTestId('sms-saved')).not.toContainText('✅');
  await fits(page);
  await page.reload();
  await expect(page.getByTestId('sms-text')).toHaveValue('GSR: kodingiz {code}');
  await expect(page.getByTestId('sms-on')).not.toBeChecked();
});

test('the client card: the button asks first, then says why nothing went', async ({ page }) => {
  const sql = database();
  const [client] = await sql<{ id: string }[]>`
    SELECT id FROM clients WHERE active AND phones::text ~ '998[0-9]{9}|\\+998' ORDER BY client_code LIMIT 1`;
  await sql.end();
  expect(client).toBeTruthy();
  await login(page);
  await page.goto(`/admin/clients/${client!.id}`);
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.message());
    void d.accept();
  });
  await page.getByTestId('client-sms-send').click();
  await expect(page.getByTestId('client-sms-said')).toBeVisible();
  expect(asked[0]).toContain('+998');
  await expect(page.getByTestId('client-sms-row')).toHaveCount(0);
  await fits(page);
});

test('cleanup: the texts are not left for the next spec', async () => {
  const sql = database();
  await sql`DELETE FROM settings WHERE key = 'client_sms'`;
  await sql.end();
});
