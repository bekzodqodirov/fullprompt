import { expect, test, type Page } from '@playwright/test';
import { createQuickBatch } from './quick-batch';

/**
 * «Lenta» as its people use it (docs/PARTIYA-LENTA.md): the logist writes, the keeper reads it and pins it, a file
 * lands in the list and in the history, the author deletes his note, and a seller gets none of it. The truck is
 * cancelled in the last test (#154).
 */
const OWNER = '+998900000001';
const LOGIST = '+998900000003';
const KEEPER = '+998900000005';
const SELLER = '+998900000009';
const runId = Date.now().toString().slice(-6);
const NOTE = `Haydovchi telefoni almashdi ${runId} https://example.com/${'a'.repeat(90)}`;
let path = '';

async function login(page: Page, phone: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(phone);
  await page.locator('input[name="password"]').fill('demo1234');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

test('the logist writes a note and adds a file; both stand in the timeline', async ({ page }) => {
  await login(page, OWNER);
  await createQuickBatch(page, { origin: 'YW', dest: 'TAS1' });
  path = new URL(page.url()).pathname;
  await login(page, LOGIST);
  await page.goto(path);
  await page.getByTestId('batch-tab-lenta').click();
  await expect(page).toHaveURL(/\/lenta(#tabs)?$/);
  await expect(page.locator('[data-testid="lenta-line"][data-key="opened"]')).toBeVisible();
  await expect(async () => {
    await page.locator('#lenta-note').fill(NOTE);
    await expect(page.getByTestId('lenta-note-save')).toBeEnabled({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.getByTestId('lenta-note-save').click();
  await expect(page.getByTestId('lenta-timeline').getByTestId('lenta-note')).toContainText(runId);
  await expect(page.locator('#lenta-note')).toHaveValue('');
  await page
    .getByTestId('lenta-files')
    .locator('input[type="file"]')
    .setInputFiles({ name: `cmr-${runId}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') });
  await expect(page.locator('[data-testid="lenta-line"][data-key="fileAdded"]')).toContainText(`cmr-${runId}.pdf`, { timeout: 15_000 });
  await fits(page);
});

test('the origin keeper reads it, pins it, and is offered no delete of a colleague’s note', async ({ page }) => {
  expect(path).toMatch(/^\/batches\//);
  await login(page, KEEPER);
  await page.goto(`${path}/lenta`);
  await expect(page.getByTestId('lenta-note-delete')).toHaveCount(0);
  await page.getByTestId('lenta-note-pin').click();
  await expect(page.getByTestId('lenta-pinned')).toContainText(runId);
  await page.goto(`${path}/lenta?tur=tarix`);
  await expect(page.getByTestId('lenta-timeline').getByTestId('lenta-note')).toHaveCount(0);
  await fits(page);
});

test('a seller opens the truck and neither the tab nor its address', async ({ page }) => {
  expect(path).toMatch(/^\/batches\//);
  await login(page, SELLER);
  await page.goto(path);
  await expect(page.getByTestId('batch-tab-mashina')).toBeVisible();
  await expect(page.getByTestId('batch-tab-lenta')).toHaveCount(0);
  expect((await page.request.get(`${path}/lenta`, { maxRedirects: 0 })).status()).not.toBe(200);
  // Nor may a hand-made upload put a file there.
  const id = path.split('/').pop()!;
  const refused = await page.request.post('/api/files/upload', {
    multipart: { entityType: 'batch', entityId: id, kind: 'file', file: { name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') } },
  });
  expect(refused.status()).toBe(403);
});

test('the author deletes the note after one question, and the history keeps that it happened', async ({ page }) => {
  expect(path).toMatch(/^\/batches\//);
  await login(page, LOGIST);
  await page.goto(`${path}/lenta`);
  await expect(async () => {
    await page.getByTestId('lenta-note-delete').click({ timeout: 1_000 });
    await expect(page.getByTestId('lenta-note-delete-sure')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.getByTestId('lenta-note-delete-sure').click();
  await expect(page.getByTestId('lenta-note')).toHaveCount(0);
  await expect(page.locator('[data-testid="lenta-line"][data-key="noteDeleted"]')).toBeVisible();
});

test('cleanup: the truck is cancelled', async ({ page }) => {
  expect(path).toMatch(/^\/batches\//);
  await login(page, OWNER);
  await page.goto(path);
  await page.getByTestId('cancel-batch').click();
  await page.locator('#cancel-reason').fill(`lenta sinov ${runId}`);
  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('cancel-batch-confirm').click();
  await expect(page.getByTestId('cancel-batch')).toHaveCount(0, { timeout: 15_000 });
});
