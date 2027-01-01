import 'dotenv/config';
import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { E2E_BOT_TOKEN } from './bot-token';

/** The client's side (0183): he answers in his cabinet, the seller's card shows it and one press makes it the prixod's. */
test.describe.configure({ mode: 'serial' });
const RUN = String(Date.now()).slice(-6);
const CHAT = 9_200_000_000 + Number(RUN);
const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
const made = { client: '', receipt: '', lot: '' };

function signed(): string {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: CHAT, first_name: 'Mijoz', language_code: 'uz' }),
  };
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(E2E_BOT_TOKEN).digest();
  return new URLSearchParams({ ...fields, hash: createHmac('sha256', secret).update(check).digest('hex') }).toString();
}

test.beforeAll(async () => {
  const [wh] = await sql`SELECT id FROM warehouses WHERE code = 'YW'`;
  const [who] = await sql`SELECT id FROM users ORDER BY created_at LIMIT 1`;
  const [c] = await sql`INSERT INTO clients (id, client_code, name, locale) VALUES (gen_random_uuid(), ${`MT${RUN}`}, ${`Mijoz ${RUN}`}, 'uz') RETURNING id`;
  made.client = c!.id as string;
  await sql`INSERT INTO client_telegram_links (id, client_id, telegram_chat_id, status, linked_at) VALUES (gen_random_uuid(), ${made.client}, ${CHAT}, 'linked', now())`;
  const [r] = await sql`INSERT INTO receipts (id, number, warehouse_id, client_id, status, created_by, confirmed_at, confirmed_by, received_at)
    VALUES (gen_random_uuid(), ${`MT-${RUN}`}, ${wh!.id}, ${made.client}, 'confirmed', ${who!.id}, now(), ${who!.id}, now()) RETURNING id`;
  made.receipt = r!.id as string;
  const [l] = await sql`INSERT INTO receipt_lots (id, receipt_id, seq, letter, cycle_no, product_name_zh, product_name_ru, box_count, dims_mode, total_weight_kg, total_volume_m3)
    VALUES (gen_random_uuid(), ${made.receipt}, 1, 'A', 1, '键盘', 'Клавиатура беспроводная с подсветкой', 1, 'mixed', 120.5, 1.25) RETURNING id`;
  made.lot = l!.id as string;
  await sql`INSERT INTO boxes (id, lot_id, seq_in_lot, short_code, status, current_warehouse_id) VALUES (gen_random_uuid(), ${made.lot}, 1, ${`MT${RUN}`}, 'in_stock', ${wh!.id})`;
});

test('the client checks the weight, chooses «o‘zim» and sends his invoice, on a phone', async ({ page }) => {
  await page.route('**/telegram-web-app.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.Telegram = { WebApp: { initData: ${JSON.stringify(signed())}, initDataUnsafe: { user: { language_code: 'uz' } }, ready() {}, expand() {} } };`,
    }),
  );
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/cabinet');
  const card = page.getByTestId('cab-prixod');
  await expect(card).toContainText(`MT-${RUN}`);
  await expect(card).toContainText('120.5');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await card.screenshot({ path: 'test-results/mijoz-1.png' });
  await card.getByTestId('cab-check-yes').click();
  await expect(card.getByTestId('cab-prixod-check')).toHaveCount(0);
  await card.getByTestId('cab-customs-client').click();
  await expect(card.getByTestId('cab-invoice-send')).toBeVisible();
  await card.getByTestId('cab-invoice-file').setInputFiles({ name: 'invoys.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') });
  await expect(card.getByTestId('cab-prixod-invoice')).toContainText('tekshiryapti');
  await expect(card.getByTestId('cab-invoice-send')).toHaveCount(0);
  await card.screenshot({ path: 'test-results/mijoz-2.png' });
});

test('the card shows what he sent, and one press makes it the prixod’s invoice', async ({ page }) => {
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill('+998900000001');
  await page.locator('input[name="password"]').fill('demo1234');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
  await page.goto(`/receipts/${made.receipt}`);
  await expect(page.getByTestId('client-said')).toBeVisible();
  await expect(page.getByTestId('client-offer')).toContainText('invoys.pdf');
  await page.getByTestId('receipt-questions').screenshot({ path: 'test-results/mijoz-3.png' });
  await page.getByTestId('client-offer-yes').click();
  await expect(page.getByTestId('client-offer')).toHaveCount(0);
  await expect(page.getByTestId('question-customs-client')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('invoys.pdf').first()).toBeVisible();
});

test('clean up', async () => {
  await sql`DELETE FROM attachments WHERE entity_id = ${made.receipt}`;
  await sql`DELETE FROM notifications WHERE payload::text LIKE ${`%MT-${RUN}%`}`;
  await sql`DELETE FROM client_notices WHERE ref_id = ${made.receipt}`;
  await sql`DELETE FROM lot_client_confirms WHERE lot_id = ${made.lot}`;
  await sql`DELETE FROM boxes WHERE lot_id = ${made.lot}`;
  await sql`DELETE FROM receipt_lots WHERE id = ${made.lot}`;
  await sql`DELETE FROM receipts WHERE id = ${made.receipt}`;
  await sql`DELETE FROM client_telegram_links WHERE client_id = ${made.client}`;
  await sql`DELETE FROM clients WHERE id = ${made.client}`;
  await sql.end();
});
