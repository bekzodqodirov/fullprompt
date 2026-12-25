import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * Stage 6 P4 — the accountant settles what customers told the AI's number about their payments: «Topildi» on a payment
 * already entered, «Topilmadi» with a typed reason, and a claim with no payment names where to enter one. The VED, who
 * sees no kassa, has no such panel. Own client, own rows, all removed by the final test and once more in afterAll.
 */

const ACCOUNTANT = '+998900000010';
const VED = '+998900000004';
const PASSWORD = 'demo1234';
const runId = String(Date.now()).slice(-6);
const PEER = `86${runId}`;
const CODE = `CK${runId}`;

const ru = JSON.parse(readFileSync('messages/ru.json', 'utf8')) as { finance: { claims: Record<string, string> } };

test.describe.configure({ mode: 'serial' });

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required for this spec’s fixture and cleanup');
  return postgres(url, { max: 1, onnotice: () => {} });
}

async function login(page: Page, phone: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(phone);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

let clientId = '';

async function cleanup() {
  if (!clientId) return;
  const sql = database();
  try {
    await sql`DELETE FROM payment_claims WHERE client_id = ${clientId}`;
    await sql`DELETE FROM client_transactions WHERE client_id = ${clientId}`;
    await sql`DELETE FROM clients WHERE id = ${clientId}`;
    clientId = '';
  } finally {
    await sql.end();
  }
}

test.beforeAll(async () => {
  const sql = database();
  try {
    const [user] = await sql<{ id: string }[]>`SELECT id FROM users WHERE phone = ${ACCOUNTANT}`;
    const [client] = await sql<{ id: string }[]>`
      INSERT INTO clients (id, client_code, name, phones) VALUES (gen_random_uuid(), ${CODE}, 'Chek mijozi', '[]'::jsonb) RETURNING id`;
    clientId = client!.id;
    await sql`
      INSERT INTO client_transactions (id, client_id, type, amount, currency, rate_to_usd, amount_usd, tx_date, created_by)
      VALUES (gen_random_uuid(), ${clientId}, 'payment', 1200, 'USD', 1, 1200, (now() AT TIME ZONE 'Asia/Tashkent')::date, ${user!.id})`;
    for (const [n, said, amount, read] of [
      [1, 'Pulni to‘ladim, 1200$', '1200$', 'Chek: 1200 USD, ' + 'uzunsozsizmatn'.repeat(8)],
      [2, 'Yana to‘ladim', null, null],
    ] as const) {
      await sql`
        INSERT INTO payment_claims (id, client_id, manager_user_id, peer_id, tg_message_id, said_text, said_amount, read_text, created_at)
        VALUES (gen_random_uuid(), ${clientId}, ${user!.id}, ${PEER}, ${n}, ${said}, ${amount}, ${read}, now() - ${`${10 - n} minutes`}::interval)`;
    }
  } finally {
    await sql.end();
  }
});
test.afterAll(cleanup);

const mine = (page: Page) => page.getByTestId('payment-claim').filter({ hasText: CODE });

test('the accountant settles both on a phone; a taken payment is not offered twice', async ({ page }) => {
  await login(page, ACCOUNTANT);
  await page.goto('/finance/reestr#cheklar');
  await expect(mine(page)).toHaveCount(2);
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: width === 360 ? 800 : 900 });
    await mine(page).first().locator('summary', { hasText: ru.finance.claims.reading! }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.getByTestId('payment-claims').screenshot({ path: `test-results/ai-pul-${width}.png` });
  }
  await page.setViewportSize({ width: 360, height: 800 });

  const first = mine(page).first();
  await first.getByTestId('claim-payment').selectOption({ index: 1 });
  await first.getByTestId('claim-found').click();
  await expect(page.getByTestId('claim-done')).toContainText(ru.finance.claims.doneMatched!);
  // No chat question stands behind this claim, so the screen says the customer is still to be told by hand.
  await expect(page.getByTestId('claim-done')).toContainText(ru.finance.claims.notTold!);

  await expect(mine(page)).toHaveCount(1);
  await expect(mine(page).getByTestId('claim-no-payment')).toBeVisible();
  await mine(page).getByTestId('claim-not-found').click();
  await mine(page).getByTestId('claim-reason').fill('Bankda ko‘rinmadi');
  await mine(page).getByTestId('claim-reject').click();
  await expect(page.getByTestId('claim-done')).toContainText(ru.finance.claims.doneRejected!);
  await expect(mine(page)).toHaveCount(0);
});

test('the VED, who sees no kassa, is not shown the cheques', async ({ page }) => {
  await login(page, VED);
  await page.goto('/finance/reestr');
  await expect(page.getByTestId('payment-claims')).toHaveCount(0);
});

test('cleanup', async () => {
  await cleanup();
  expect(clientId).toBe('');
});
