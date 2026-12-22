import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';
import sharp from 'sharp';

/**
 * A file pressed on a card is DOWNLOADED and opens no window (the owner,
 * 2026-12-22: «filelarni alohida oynada ochadgan qilma togridan togri skachat
 * qilib olinsa ham boladi»).
 *
 * A PDF on a DESKTOP, because that is where the tab used to open: the server
 * answers a PDF `inline`, and a mouse press was left to the browser. An XLSX
 * would prove nothing — it was always a download.
 */

const OWNER = '+998900000001';
const PASSWORD = 'demo1234';
const NAME = 'накладная-7.pdf';
const PHOTO = 'karobka-7.png';

test.describe.configure({ mode: 'serial' });

async function login(page: Page) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(OWNER);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

/** Chosen by what it needs, never «the newest»: the shared database ends with other specs' voided prixods, which take no file. */
async function confirmedReceipt(): Promise<string> {
  const sql = postgres(process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/gsr_dev', { max: 1 });
  try {
    const [row] = await sql<{ id: string }[]>`
      SELECT id FROM receipts WHERE status = 'confirmed' ORDER BY created_at, id LIMIT 1`;
    expect(row, 'a confirmed prixod').toBeTruthy();
    return row!.id;
  } finally {
    await sql.end();
  }
}

let cardUrl = '';

test('a PDF on the prixod card downloads: no new window, the card stays', async ({ page, context }) => {
  await login(page);
  cardUrl = `/receipts/${await confirmedReceipt()}`;
  await page.goto(cardUrl);

  const panel = page.getByTestId('receipt-files');
  await panel.locator('input[type="file"]').last().setInputFiles({
    name: NAME,
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'),
  });
  const link = page.locator('a[href^="/api/attachments/"]', { hasText: NAME });
  await expect(link).toBeVisible();

  // The control: the file itself still answers «open me» — the press is what changed.
  const plain = await page.request.get((await link.getAttribute('href'))!);
  expect(plain.headers()['content-disposition']).toMatch(/^inline;/);

  let opened = 0;
  context.on('page', () => (opened += 1));
  const before = page.url();
  const download = page.waitForEvent('download');
  await link.click();
  const file = await download;
  expect(file.url()).toContain('/api/dl/');
  expect(opened).toBe(0);
  expect(page.url()).toBe(before);
  await expect(link).toBeVisible();

  const signed = await page.request.get(file.url());
  const disposition = signed.headers()['content-disposition'] ?? '';
  expect(disposition).toMatch(/^attachment;/);
  // Read off the header: a headless Chromium with no locale saves a Cyrillic
  // name as «download», which says nothing about a person's browser.
  expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent(NAME)}`);
});

test('an opened photo has a button that downloads the original, and the photo stays open', async ({ page, context }) => {
  expect(cardUrl).not.toBe('');
  await login(page);
  await page.goto(cardUrl);
  // Its own photo: a lot photo borrowed from the shared database may be a row with no bytes.
  await page.getByTestId('receipt-files').locator('input[type="file"]').last().setInputFiles({
    name: PHOTO,
    mimeType: 'image/png',
    buffer: await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#8899aa' } }).png().toBuffer(),
  });
  const thumb = page.getByTestId('receipt-files').getByRole('img', { name: PHOTO });
  await thumb.click();
  const overlay = page.getByRole('button', { name: 'Close' });
  await expect(overlay).toBeVisible();

  let opened = 0;
  context.on('page', () => (opened += 1));
  const download = page.waitForEvent('download');
  await page.getByTestId('photo-download').click();
  const signed = await page.request.get((await download).url());
  expect(signed.headers()['content-type']).toMatch(/^image\//);
  expect(signed.headers()['content-disposition']).toMatch(/^attachment;/);
  expect(opened).toBe(0);
  await expect(overlay).toBeVisible();
  await expect(page).toHaveURL(cardUrl);

  await overlay.click({ position: { x: 5, y: 5 } });
  await expect(overlay).toHaveCount(0);
  await expect(page.getByTestId('photo-download')).toHaveCount(0);
});

test('both are taken off the prixod again', async ({ page }) => {
  expect(cardUrl).not.toBe('');
  await login(page);
  await page.goto(cardUrl);
  const panel = page.getByTestId('receipt-files');
  for (const mine of [
    panel.locator('span:has(> a[href^="/api/attachments/"])', { hasText: NAME }),
    panel.locator('span', { has: page.getByRole('img', { name: PHOTO }) }),
  ]) {
    await mine.getByRole('button', { name: '✕' }).click();
    await expect(mine).toHaveCount(0);
  }
});
