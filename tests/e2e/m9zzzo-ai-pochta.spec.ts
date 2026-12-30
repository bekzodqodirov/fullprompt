import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/** «Pochta» (0179): the page of the AI's letters — read, changed, refused; and closed to who does not answer them. */
const url = process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/gsr_test';
const THREAD = '01a00000-0179-7000-8000-000000000001';
const LETTER = '01a00000-0179-7000-8000-000000000002';
const DRAFT = '01a00000-0179-7000-8000-000000000003';

async function db<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(url, { max: 1 });
  try {
    return await fn(sql);
  } finally {
    await sql.end();
  }
}

async function login(page: Page, phone: string) {
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(phone);
  await page.locator('input[name="password"]').fill('demo1234');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

test.describe.configure({ mode: 'serial' });

test('the admin reads the letter and the AI’s answer, at a phone’s width', async ({ page }) => {
  await db(async (sql) => {
    await sql`DELETE FROM mail_threads WHERE id = ${THREAD}`;
    await sql`INSERT INTO mail_threads (id, from_address, from_name, subject, last_in_at) VALUES (${THREAD}, 'ali.valiyev.xarid-bolimi@juda-uzun-kompaniya-nomi.uz', 'Ali Valiyev', 'Xitoydan yuk narxi', now())`;
    await sql`INSERT INTO mail_messages (id, thread_id, direction, message_id, subject, body, refused_files, sent_at)
      VALUES (${LETTER}, ${THREAD}, 'in', '<e2e-0179@x>', 'Xitoydan yuk narxi', ${'Salom! Ivudan Toshkentga 5 kub, 800 kg kiyim. ' + 'x'.repeat(90)}, '[{"name":"invoys.exe","why":"program"}]'::jsonb, now())`;
    await sql`INSERT INTO mail_drafts (id, thread_id, anchor_id, status, body, question, run)
      VALUES (${DRAFT}, ${THREAD}, ${LETTER}, 'pending', 'Assalomu alaykum! Taxminan 800 $.', 'Avia manzilini beramizmi?', '{"blocks":[],"warnings":[],"notes":["Sinov eslatmasi"],"actions":[]}'::jsonb)`;
  });
  await login(page, '+998900000001');
  await page.goto('/suhbatlar/pochta');
  await expect(page.getByTestId('mail-settings')).toBeVisible();
  await expect(page.getByTestId('mail-on')).not.toBeChecked();
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(await fits()).toBe(true);
  await page.getByTestId('mail-row').filter({ hasText: 'Ali Valiyev' }).click();
  await expect(page.getByTestId('mail-letters')).toContainText('800 kg');
  await expect(page.getByTestId('mail-letters')).toContainText('invoys.exe');
  await expect(page.getByTestId('mail-question')).toContainText('Avia');
  await expect(page.getByTestId('mail-hits')).toContainText('Sinov eslatmasi');
  await expect(page.getByTestId('mail-answer')).toHaveValue('Assalomu alaykum! Taxminan 800 $.');
  expect(await fits()).toBe(true);
});

test('with no mailbox connected nothing is sent, and what was typed stays', async ({ page }) => {
  await login(page, '+998900000001');
  await page.goto(`/suhbatlar/pochta/${THREAD}`);
  await page.getByTestId('mail-answer').fill('O‘zim yozdim');
  await page.getByTestId('mail-send').click();
  await expect(page.getByTestId('mail-said')).toBeVisible();
  await expect(page.getByTestId('mail-answer')).toHaveValue('O‘zim yozdim');
  await page.getByTestId('mail-reject').click();
  await expect(page.getByTestId('mail-reject')).toHaveCount(0);
  await expect(page.getByTestId('mail-thread-state')).toBeVisible();
  expect(await db((sql) => sql`SELECT status FROM mail_drafts WHERE id = ${DRAFT}`)).toMatchObject([{ status: 'rejected' }]);
});

test('a packer finds no letters', async ({ page }) => {
  await login(page, '+998900000006');
  await page.goto(`/suhbatlar/pochta/${THREAD}`);
  await expect(page).not.toHaveURL(/pochta/);
});

test('cleanup', async () => {
  await db((sql) => sql`DELETE FROM mail_threads WHERE id = ${THREAD}`);
});
