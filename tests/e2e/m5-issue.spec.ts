import { expect, test } from '@playwright/test';
import { departCodeless } from './depart';

/**
 * M5 e2e (logist, phone): export batch to a customs WH → unload flips cargo
 * to ready_for_pickup → VED doc drafts download → issue to the client with
 * receiver capture → handover act PDF.
 */

const LOGIST_PHONE = '+998900000003';
const PASSWORD = 'demo1234';

test('export → ready_for_pickup → issue with handover act', async ({ page }) => {
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(LOGIST_PHONE);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');

  // Plan YW → AND (customs), 1 box of the first lot
  await page.goto('/plans/new');
  await page.getByTestId('plan-origin').selectOption({ label: 'YW' });
  await page.getByTestId('plan-dest').selectOption({ label: 'AND' });
  // First row with a REAL client (GS…): unclaimed rows carry a marking, not
  // a client code, and the issue step below needs a searchable client.
  const firstRow = page
    .locator('#plan-stock-table tbody tr')
    .filter({ hasText: /GS\d+/ })
    .first();
  await expect(firstRow).toBeVisible({ timeout: 10_000 });
  // «GS777-A» — the cell carries the «❓ tekshirilmagan» chip under it.
  const rowCode = /GS\d+-[A-Z]+/.exec(await firstRow.locator('td').nth(1).innerText())![0];
  const clientCode = rowCode.split('-')[0]!;
  await firstRow.locator('input').fill('1');
  await page.getByTestId('submit-plan').click();
  await expect(page).toHaveURL(/\/plans\/[0-9a-f-]+$/, { timeout: 15_000 });
  await page.getByTestId('verdict-approve').click();
  await expect(page).toHaveURL(/\/batches\/[0-9a-f-]+$/, { timeout: 15_000 });
  const batchUrl = page.url();

  // VED drafts respond
  const invoiceRes = await page.request.get(`${new URL(batchUrl).pathname.replace('/batches/', '/api/batches/')}/invoice`);
  expect(invoiceRes.status()).toBe(200);
  expect((await invoiceRes.body()).subarray(0, 2).toString()).toBe('PK');
  const packingRes = await page.request.get(`${new URL(batchUrl).pathname.replace('/batches/', '/api/batches/')}/packing`);
  expect(packingRes.status()).toBe(200);

  // Load + depart
  await page.getByTestId('open-loading').click();
  await expect(page.getByTestId('load-counter')).toHaveText(/0\/1/, { timeout: 10_000 });
  await page.getByRole('button', { name: /🏷/ }).click();
  await page.locator('button:has(span.font-mono)').filter({ hasText: /YW\d{2}-/ }).first().click();
  await expect(page.getByTestId('load-counter')).toHaveText(/1\/1/);
  await expect(page.getByTestId('sync-banner')).not.toContainText('🔄', { timeout: 15_000 });
  await page.goto(batchUrl);
  await page.getByTestId('finish-loading').click();
  page.once('dialog', (d) => void d.accept()); // depart confirm
  await departCodeless(page);
  // The depart button is itself labelled 🚀; the unloading door is drawn only
  // once the truck is on the road.
  await expect(page.getByTestId('open-unloading')).toBeVisible({ timeout: 15_000 });

  // Unload at AND → ready_for_pickup
  await page.getByTestId('open-unloading').click();
  await expect(page.getByTestId('unload-counter')).toHaveText(/0\/1/, { timeout: 10_000 });
  await page.getByRole('button', { name: /🏷/ }).click();
  // The SERVER's answer, not the screen's: the counter turns 1/1 before the
  // scan is even queued, so «no 🔄 on the banner» can be read in the instant
  // before the queue fills — and leaving the screen then takes the page the
  // queue lives on, so the counter below finds nothing (green here, red on a
  // slower runner). An empty queue posts nothing, so this is the scan's POST.
  const unloadSynced = page.waitForResponse(
    (r) => r.url().includes('/api/scan/sync') && r.request().method() === 'POST' && r.ok(),
  );
  await page.locator('button:has(span.font-mono)').filter({ hasText: /YW\d{2}-/ }).first().click();
  await expect(page.getByTestId('unload-counter')).toHaveText(/1\/1/);
  await unloadSynced;
  await expect(page.getByTestId('sync-banner')).not.toContainText('🔄', { timeout: 15_000 });

  // Hand it out at AND, as the same logist: since 2026-12-22 neither a debt
  // nor a missing price stands in the way (docs/YUK-BERISH.md), so nobody
  // else has to be called to the counter.
  await page.goto('/issue');
  await page.getByTestId('issue-warehouse').selectOption({ label: 'AND' });
  await page.getByTestId('issue-search').fill(clientCode);
  await page.getByTestId('issue-party').filter({ hasText: clientCode }).first().click();
  const line = page.getByTestId('issue-line').filter({ hasText: rowCode }).first();
  await expect(line).toBeVisible({ timeout: 10_000 });
  await line.locator('input').fill('1');
  await page.getByTestId('issue-receiver').click();
  await page.getByTestId('issue-person-name').fill('Karim Olib Ketuvchi');
  await page.getByTestId('issue-person-phone').fill('+998907778899');
  await page.getByTestId('issue-give').click();

  // Success + act PDF
  await expect(page.getByTestId('issue-act')).toBeVisible({ timeout: 15_000 });
  const actHref = await page.getByTestId('issue-act').getAttribute('href');
  const actRes = await page.request.get(actHref!);
  expect(actRes.status()).toBe(200);
  expect(actRes.headers()['content-type']).toContain('application/pdf');
  expect((await actRes.body()).subarray(0, 4).toString()).toBe('%PDF');
});
