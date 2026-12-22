import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * Boshqaruv → «Zaxira nusxa»: who is handed the evening's dump (the owner,
 * 2026-12-22). The sending itself is off on this server (`BACKUP_TELEGRAM=off`,
 * playwright.config.ts) and proven in backup-telegram.integration.test.ts; here
 * is the half a person touches.
 *
 * The recipient is CONFIGURATION: whatever stood before is put back by the last
 * test, and the super admin minted here is deactivated.
 */
const OWNER = '+998900000001';
const ADMIN = '+998900000002';
const RUN = String(Date.now()).slice(-7);
const NAME = `ZX Zaxira oluvchi ${RUN}`;
let personId = '';
let before: string | null = null;

test.describe.configure({ mode: 'serial' });

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required to mint and clean this spec');
  return postgres(url, { max: 1, onnotice: () => {} });
}

async function login(page: Page, phone: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(phone);
  await page.locator('input[name="password"]').fill('demo1234');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

async function fitsTheScreen(page: Page) {
  const { client, scroll } = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(scroll, `document ${scroll}px in a ${client}px window`).toBeLessThanOrEqual(client);
}

test('mint: a second super admin whose Telegram is linked, and nobody chosen', async () => {
  const sql = database();
  try {
    const [row] = await sql`SELECT value #>> '{}' AS v FROM settings WHERE key = 'backup_telegram_to'`;
    before = (row?.v as string | undefined) ?? null;
    await sql`DELETE FROM settings WHERE key = 'backup_telegram_to'`;
    const [user] = await sql`
      INSERT INTO users (id, full_name, phone, password_hash)
      VALUES (gen_random_uuid(), ${NAME}, ${`+99894${RUN}`}, 'x') RETURNING id`;
    personId = user!.id as string;
    await sql`INSERT INTO user_roles (user_id, role_id) SELECT ${personId}, id FROM roles WHERE code = 'super_admin'`;
    await sql`
      INSERT INTO telegram_links (id, user_id, telegram_chat_id, status, linked_at)
      VALUES (gen_random_uuid(), ${personId}, ${7_200_000_000 + Number(RUN)}, 'linked', now())`;
  } finally {
    await sql.end();
  }
});

test('nobody chosen: said in red here and on the home, and the person is chosen in one press', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByTestId('adm-backup')).toHaveText(/⚠/);
  await page.goto('/admin');
  const panel = page.getByTestId('backup-telegram');
  await expect(panel.getByTestId('backup-nobody')).toBeVisible();
  await expect(panel.getByTestId('backup-send-now')).toHaveCount(0);
  await panel.getByTestId('backup-person').selectOption({ label: NAME });
  await fitsTheScreen(page);
  await panel.getByTestId('backup-person-save').click();
  await expect(panel.getByTestId('backup-nobody')).toHaveCount(0);
  await expect(panel.getByTestId('backup-person')).toHaveValue(personId);
  await expect(panel.getByTestId('backup-person-save')).toHaveCount(0);

  await panel.getByTestId('backup-send-now').click();
  await expect(panel.getByTestId('backup-sent-note')).toBeVisible();
  await fitsTheScreen(page);
  await page.reload();
  await expect(page.getByTestId('backup-person')).toHaveValue(personId);
});

test('a standing complaint is on the panel in words, long ones included', async ({ page }) => {
  const sql = database();
  const detail = `${NAME}ga yuborilmadi — Telegram qabul qilmadi (418): ${'x'.repeat(120)}`;
  try {
    await sql`INSERT INTO system_signals (key, detail) VALUES ('backup:telegram:2041-01-01:unsent', ${detail})`;
    await login(page, OWNER);
    await expect(page.getByTestId('adm-backup')).toHaveText(/⚠/);
    await page.goto('/admin');
    await expect(page.getByTestId('backup-trouble')).toContainText('418');
    await fitsTheScreen(page);
  } finally {
    await sql`DELETE FROM system_signals WHERE key = 'backup:telegram:2041-01-01:unsent'`;
    await sql.end();
  }
});

test('an admin who is no super admin reads it and changes nothing', async ({ page }) => {
  await login(page, ADMIN);
  await page.goto('/admin');
  await expect(page.getByTestId('backup-person-name')).toHaveText(NAME);
  await expect(page.getByTestId('backup-person')).toHaveCount(0);
  await expect(page.getByTestId('backup-send-now')).toHaveCount(0);
});

test('«Yuborilmasin» switches it off, and the old sentence about this one server is back', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/admin');
  const offsite = page.getByTestId('backup-offsite-none');
  const withTelegram = await offsite.innerText();
  await page.getByTestId('backup-person').selectOption('off');
  await page.getByTestId('backup-person-save').click();
  await expect(page.getByTestId('backup-telegram-last')).toHaveCount(0);
  await expect(page.getByTestId('backup-telegram-off')).toBeVisible();
  await expect(offsite).not.toHaveText(withTelegram);
  // The title says «every day at 21:00»: somebody with no select under it must be told it is off.
  await login(page, ADMIN);
  await page.goto('/admin');
  await expect(page.getByTestId('backup-telegram-off')).toBeVisible();
});

test('the chosen person is no super admin any more: the admin is not sent looking for a box that is not there', async ({ page }) => {
  const sql = database();
  try {
    await sql`UPDATE settings SET value = to_jsonb(gen_random_uuid()::text) WHERE key = 'backup_telegram_to'`;
  } finally {
    await sql.end();
  }
  await login(page, ADMIN);
  await page.goto('/admin');
  const asked = await page.getByTestId('backup-nobody').innerText();
  await fitsTheScreen(page);
  await login(page, OWNER);
  await page.goto('/admin');
  await expect(page.getByTestId('backup-nobody')).not.toHaveText(asked);
  await expect(page.getByTestId('backup-person')).toBeVisible();
});

test('cleanup: the setting as it was, the minted super admin gone from every list', async () => {
  const sql = database();
  try {
    await sql`DELETE FROM settings WHERE key = 'backup_telegram_to'`;
    if (before !== null) {
      await sql`INSERT INTO settings (key, value) VALUES ('backup_telegram_to', to_jsonb(${before}::text))`;
    }
    await sql`DELETE FROM telegram_links WHERE user_id = ${personId}`;
    await sql`DELETE FROM user_roles WHERE user_id = ${personId}`;
    await sql`UPDATE users SET active = false WHERE id = ${personId}`;
    const [left] = await sql`SELECT count(*)::int AS n FROM users WHERE id = ${personId} AND active`;
    expect(left!.n).toBe(0);
  } finally {
    await sql.end();
  }
});
