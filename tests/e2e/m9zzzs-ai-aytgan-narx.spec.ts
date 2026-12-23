import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * «🤖 AI aytgan narx» on a lead's card (stage 4) — what only a browser can show:
 *
 *  1. the seller reads what the customer was told, the older price struck through, and why one of them never reached
 *     the card, on a 360 px phone in Russian and at 1280 px;
 *  2. cleanup, a FINAL TEST; the same runs in afterAll as a net.
 */

const SELLER = '+998900000009';
const PASSWORD = 'demo1234';
const runId = String(Date.now()).slice(-6);
const LEAD = randomUUID();
const PEER = `86${runId}`;

test.describe.configure({ mode: 'serial' });

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required for this spec’s fixture and cleanup');
  return postgres(url, { max: 1, onnotice: () => {} });
}

async function login(page: Page, phone: string) {
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(phone);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

async function drop() {
  const sql = database();
  try {
    await sql`DELETE FROM agent_quotes WHERE entity_id = ${LEAD}`;
    await sql`DELETE FROM leads WHERE id = ${LEAD}`;
  } finally {
    await sql.end();
  }
}

test.beforeAll(async () => {
  const sql = database();
  try {
    const [seller] = await sql<{ id: string }[]>`SELECT id FROM users WHERE phone = ${SELLER}`;
    const [stage] = await sql<{ id: string }[]>`SELECT id FROM lead_stages WHERE kind = 'open' ORDER BY sort_order LIMIT 1`;
    await sql`INSERT INTO leads (id, name, stage_id, owner_id, created_by) VALUES (${LEAD}, ${`AI narx ${runId}`}, ${stage!.id}, ${seller!.id}, ${seller!.id})`;
    const quote = (told: string, kind: string, status: string, written: boolean, skip: string | null, minutesAgo: number) => sql`
      INSERT INTO agent_quotes (id, manager_user_id, peer_id, kind, entity_type, entity_id, told_usd, unit, kg, m3, told_at, valid_until, status, card_written, card_skip)
      VALUES (${randomUUID()}, ${seller!.id}, ${PEER}::bigint, ${kind}, 'lead', ${LEAD}, ${told}, 'm3', 12450.75, 105.125,
              now() - make_interval(mins => ${minutesAgo}), now() + interval '7 days', ${status}, ${written}, ${skip})`;
    await quote('1234567.89', 'table', 'told', true, null, 5);
    await quote('2400', 'table', 'superseded', false, 'kartadagi kub yoki kg mijoz aytganidan boshqacha — odam kiritgan', 60);
  } finally {
    await sql.end();
  }
});

test.afterAll(drop);

for (const [width, height] of [
  [360, 800],
  [1280, 900],
] as const) {
  test(`the seller reads the told prices at ${width} px, inside the screen`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await login(page, SELLER);
    await page.goto(`/crm/leads/${LEAD}`);
    const panel = page.getByTestId('ai-told-prices');
    await expect(panel).toBeVisible();
    const rows = page.getByTestId('ai-told-price');
    if (!(await rows.first().isVisible())) await panel.locator('summary').first().click();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toHaveAttribute('data-status', 'told');
    await expect(rows.nth(0)).toContainText(/\$1.234.567\.89/);
    await expect(rows.nth(1)).toHaveAttribute('data-status', 'superseded');
    await expect(rows.nth(1)).toContainText('odam kiritgan');
    const [client, scroll] = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]);
    expect(client).toBe(width);
    expect(scroll).toBeLessThanOrEqual(width);
    const box = await panel.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  });
}

test('cleanup', async () => {
  await drop();
  const sql = database();
  try {
    expect(await sql`SELECT 1 FROM agent_quotes WHERE entity_id = ${LEAD}`).toHaveLength(0);
  } finally {
    await sql.end();
  }
});
