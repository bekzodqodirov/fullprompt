import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * «AI sotuvchi → O‘zi yozishi» (stage 8, docs/ai-toliq/qurish/STAGE-7-9.md Part B) — what only a browser can show:
 *
 *  1. nothing goes until the texts are approved: the page says so, a figure is refused in words with the text kept, the
 *     approval stands after a fresh load, and «Остановить» stops it;
 *  2. a person who said «yozmang» is listed in their own words, and lifting it takes two presses;
 *  3. a seller who does not run the AI is sent away;
 *  4. cleanup, a FINAL TEST with an afterAll net (#183): an approved greeting is CONFIGURATION — it would write to
 *     every linked customer of the database on the next Friday.
 */

const OWNER = '+998900000001';
const SELLER = '+998900000009';
const PASSWORD = 'demo1234';
const PERSON = `77${String(Date.now()).slice(-8)}`;
const SAID = 'Iltimos, menga boshqa yozmang';
const PAGE = '/suhbatlar/ai/yozishi';

const ru = (JSON.parse(readFileSync('messages/ru.json', 'utf8')) as { agentAi: { yozishi: Record<string, string>; saved: string } }).agentAi;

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

async function fitsThePhone(page: Page) {
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
}

let seatBefore: string | null = null;
let ready = false;
let restored = false;

async function restore() {
  if (!ready || restored) return;
  const sql = database();
  try {
    await sql.begin(async (tx) => {
      await tx`DELETE FROM agent_first_plans WHERE campaign_id IN (SELECT id FROM agent_campaigns WHERE kind = 'friday')`;
      await tx`DELETE FROM agent_campaigns WHERE kind = 'friday'`;
      await tx`DELETE FROM agent_contact_stops WHERE tg_user_id = ${PERSON}::bigint`;
      await tx`UPDATE agent_config SET owner_user_id = ${seatBefore} WHERE id = 1`;
    });
    restored = true;
  } finally {
    await sql.end();
  }
}

test.beforeAll(async () => {
  const sql = database();
  try {
    const [config] = await sql<{ owner_user_id: string | null }[]>`SELECT owner_user_id FROM agent_config WHERE id = 1`;
    seatBefore = config!.owner_user_id;
    const [{ n }] = (await sql`SELECT count(*)::int AS n FROM agent_campaigns WHERE kind = 'friday'`) as unknown as [{ n: number }];
    expect(n, 'an earlier spec left a greeting behind').toBe(0);
    ready = true;
    const [owner] = await sql<{ id: string }[]>`SELECT id FROM users WHERE phone = ${OWNER}`;
    await sql`UPDATE agent_config SET owner_user_id = ${owner!.id} WHERE id = 1`;
    await sql`INSERT INTO agent_contact_stops (tg_user_id, scope, source, said) VALUES (${PERSON}::bigint, 'all', 'words', ${SAID})`;
  } finally {
    await sql.end();
  }
});

test.afterAll(restore);

test('the greeting: off until approved, a figure refused, approved, stopped', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai?bolim=sozlamalar');
  await page.getByTestId('agent-yozishi-door').click();
  await expect(page).toHaveURL(PAGE);
  await fitsThePhone(page);
  const state = page.getByTestId('greeting-state');
  await expect(state).toHaveText(ru.yozishi.off!);

  const text = page.getByTestId('greeting-text-ru');
  const kept = await text.inputValue();
  await text.fill('Скидка 10% только сегодня');
  await page.getByTestId('greeting-approve').click();
  await expect(page.getByTestId('greeting-card').getByText(ru.yozishi.off!)).toBeVisible();
  await expect(text).toHaveValue('Скидка 10% только сегодня');
  await fitsThePhone(page);

  await text.fill(kept);
  await page.getByTestId('greeting-approve').click();
  await expect(state).toContainText('14:00');
  await page.goto(PAGE);
  await expect(state).toContainText('14:00');
  await expect(page.getByTestId('greeting-approve')).toBeDisabled();
  await fitsThePhone(page);

  await page.getByTestId('greeting-pause').click();
  await expect(state).toHaveText(ru.yozishi.paused!);
  await expect(page.getByTestId('greeting-pause')).toHaveCount(0);
});

test('«yozmang»: listed in the customer’s words, lifted on the second press', async ({ page }) => {
  await login(page, OWNER);
  await page.goto(PAGE);
  const row = page.getByTestId('contact-stop').filter({ hasText: SAID });
  await expect(row).toHaveCount(1);
  const lift = row.getByTestId('stop-lift');
  await lift.click();
  await expect(lift).toHaveText(ru.yozishi.liftSure!);
  await expect(row).toHaveCount(1);
  await fitsThePhone(page);
  await lift.click();
  await expect(row).toHaveCount(0);
});

test('a seller who does not run the AI is sent away', async ({ page }) => {
  await login(page, SELLER);
  await page.goto(PAGE);
  await expect(page).toHaveURL('/');
});

test('cleanup: the greeting, the stop and the seat are as they were', async () => {
  await restore();
  const sql = database();
  try {
    const [left] = await sql<{ n: number; seat: string | null }[]>`
      SELECT (SELECT count(*)::int FROM agent_campaigns) + (SELECT count(*)::int FROM agent_contact_stops WHERE tg_user_id = ${PERSON}::bigint) AS n,
             (SELECT owner_user_id FROM agent_config WHERE id = 1) AS seat`;
    expect(left).toEqual({ n: 0, seat: seatBefore });
  } finally {
    await sql.end();
  }
});
