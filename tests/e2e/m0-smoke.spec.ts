import { expect, test } from '@playwright/test';

/**
 * M0 demo flow (docs/PLAN.md): log in as admin → create a warehouse → create
 * a client → verify both appear → verify the audit browser recorded it all.
 * Runs against a seeded database.
 */

const ADMIN_PHONE = '+998900000001';
const PASSWORD = 'demo1234';
const runId = Date.now().toString().slice(-6);

test('login rejects a wrong password', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel(/телефон|telefon|电话/i).fill(ADMIN_PHONE);
  await page.locator('input[name="password"]').fill('wrong-password');
  await page.locator('main form button[type="submit"]').first().click();
  // Inside <main>: Next's own route announcer is an (empty) role=alert on <body>, and once it mounts a bare
  // getByRole('alert') matches two elements and strict mode refuses — a race that failed one local run (#1628).
  await expect(page.locator('main').getByRole('alert')).toBeVisible();
});

test('admin creates warehouse + client, sees them in audit', async ({ page }) => {
  // Login
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(ADMIN_PHONE);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');

  // No horizontal scroll at 360px (spec §15)
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(360);

  // Admin navigation is the HUB at /admin plus a way back to it — the tab
  // strip that used to duplicate the hub's buttons is gone (owner,
  // 2026-07-28: "tepadagi menyu turibdi, u kerak emas"). The workspace strip
  // (2026-09-26) is absent on the home and on Boshqaruv for the same reason…
  await expect(page.getByTestId('ws-tabs')).toHaveCount(0);
  await page.goto('/admin/warehouses');
  await expect(page.getByTestId('ws-tabs')).toHaveCount(0);
  await expect(page.getByTestId('admin-back')).toBeVisible();
  // …and present on a job's list page — the control, or a strip that never
  // renders anywhere would pass the two lines above.
  await page.goto('/admin/clients');
  await expect(page.getByTestId('ws-tabs')).toBeVisible();

  // Create a warehouse
  await page.goto('/admin/warehouses/new');
  await page.locator('input[name="code"]').fill(`T${runId}`);
  await page.locator('input[name="batchPrefix"]').fill(`T${runId}`);
  await page.locator('input[name="name"]').fill(`Test WH ${runId}`);
  await page.locator('select[name="country"]').selectOption('UZ');
  await page.locator('select[name="type"]').selectOption('distribution');
  await page.locator('select[name="timezone"]').selectOption('Asia/Tashkent');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/admin/warehouses');
  await expect(page.getByText(`Test WH ${runId}`)).toBeVisible();

  // Create a client bound to the seeded sales manager
  await page.goto('/admin/clients/new');
  await page.locator('input[name="clientCode"]').fill(`GS9${runId}`);
  await page.locator('input[name="name"]').fill(`Test Client ${runId}`);
  await page.locator('select[name="salesManagerId"]').selectOption({ label: 'Dilnoza (Sales)' });
  await page.locator('main form button[type="submit"]').first().click();
  // Saving lands on the new client CARD so the assigned code is visible
  // (owner: the list hid what code the system gave).
  // The address card (0152): when it did not go to the seller, the outcome
  // rides the address — and here it never can, because no demo person has a
  // linked Telegram (the presser is the owner and the seller is Dilnoza, both
  // unlinked: `unlinked`), so the card's sentence is on the page. The whole
  // closed set is allowed so a linked leftover cannot turn this red for the
  // wrong reason.
  await expect(page).toHaveURL(
    /\/admin\/clients\/[0-9a-f-]{36}(\?manzil=(presser|muted|muted_unlinked|nobody|unlinked|failed))?$/,
  );
  await expect(page.getByTestId('address-card-flash')).toBeVisible();
  // The heading, not any text on the page: a custom LOOKUP field pointing at
  // clients is a configuration the owner may legitimately add, and it puts
  // every client's name into an <option> on this very card.
  await expect(page.getByRole('heading', { name: `Test Client ${runId}` })).toBeVisible();
  await expect(page.getByRole('heading', { name: `GS9${runId}` })).toBeVisible();

  // Client code format validation rejects a malformed code (too short)
  await page.goto('/admin/clients/new');
  await page.locator('input[name="clientCode"]').fill('X');
  await page.locator('input[name="name"]').fill('Bad Code');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page.locator('main').getByRole('alert')).toBeVisible();

  // Audit browser shows the creations
  // In the TABLE: the person filter above it lists every user, and a name holding «warehouse» or «client» is a
  // hidden <option> that `getByText(…).first()` takes before any row (CI runs this spec on the database the
  // vitest run left its fixture people in).
  await page.goto('/admin/audit');
  const rows = page.locator('main table');
  await expect(rows.getByText('warehouse').first()).toBeVisible();
  await expect(rows.getByText('client').first()).toBeVisible();
});

test('warehouse-scoped operator sees no admin nav', async ({ page }) => {
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill('+998900000006');
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
  await expect(page.getByTestId('ws-tabs')).toHaveCount(0);
  // Direct admin URL bounces back home (server-side gate)
  await page.goto('/admin/warehouses');
  await expect(page).toHaveURL('/');
});
