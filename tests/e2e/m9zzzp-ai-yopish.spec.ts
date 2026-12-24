import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * Stage 5 «Savdoni o'zi yopadi» (docs/ai-toliq/qurish/STAGE-4-6.md «Part 5 as built») — what only a browser can show:
 *
 *  1. the owner sets how many codes a day the AI may open, how long each is watched and when an empty one is asked
 *     about; the numbers stand after a fresh load, and a limit of nought is refused in words;
 *  2. «Nazoratda» stands in the code's row on «Huquqlar» and cannot be chosen yet;
 *  3. cleanup, a FINAL TEST with an afterAll net (#183): the settings are CONFIGURATION every later spec reads.
 */

const OWNER = '+998900000001';
const PASSWORD = 'demo1234';
const KEYS = ['agent_code_per_day', 'agent_code_watch_days', 'agent_code_watch_from', 'agent_code_idle_days', 'agent_expected_arrival'];
const ru = (JSON.parse(readFileSync('messages/ru.json', 'utf8')) as { agentAi: { holat: Record<string, string> } }).agentAi;

test.describe.configure({ mode: 'serial' });

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required for this spec’s cleanup');
  return postgres(url, { max: 1, onnotice: () => {} });
}

type Row = Record<string, unknown>;
let saved: Row[] = [];
let ready = false;
let restored = false;

async function restore() {
  if (!ready || restored) return;
  const sql = database();
  try {
    await sql.begin(async (tx) => {
      await tx`DELETE FROM settings WHERE key = ANY(${KEYS})`;
      for (const s of saved) {
        await tx`INSERT INTO settings (key, value, updated_by, updated_at)
                 VALUES (${s.key as string}, ${tx.json(s.value as never)}, ${s.updated_by as string | null}, ${s.updated_at as Date})`;
      }
    });
    restored = true;
  } finally {
    await sql.end();
  }
}

test.beforeAll(async () => {
  const sql = database();
  try {
    saved = await sql<Row[]>`SELECT * FROM settings WHERE key = ANY(${KEYS})`;
    ready = true;
    await sql`DELETE FROM settings WHERE key = ANY(${KEYS})`;
  } finally {
    await sql.end();
  }
});

test.afterAll(restore);

async function login(page: Page) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(OWNER);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

async function fitsThePhone(page: Page) {
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
}

test('the day’s limit and the two waits are saved', async ({ page }) => {
  await login(page);
  await page.goto('/suhbatlar/ai?bolim=sozlamalar');
  const form = page.getByTestId('agent-code-rules');
  await form.scrollIntoViewIfNeeded();
  await expect(form.getByTestId('agent-code-per-day')).toHaveValue('10');
  await expect(form.getByTestId('agent-code-watch')).toHaveValue('14');
  await expect(form.getByTestId('agent-code-idle')).toHaveValue('60');
  await expect(form.getByTestId('agent-code-arrival')).toBeChecked();
  await fitsThePhone(page);

  await form.getByTestId('agent-code-per-day').fill('0');
  await form.getByTestId('agent-code-save').click();
  await expect(form.getByTestId('agent-error')).toBeVisible();
  await form.getByTestId('agent-code-per-day').fill('7');
  await form.getByTestId('agent-code-idle').fill('45');
  await form.getByTestId('agent-code-save').click();
  await expect(form.getByTestId('agent-error')).toHaveCount(0);
  await expect
    .poll(async () => {
      const sql = database();
      try {
        return (await sql`SELECT value FROM settings WHERE key = 'agent_code_per_day'`)[0]?.value ?? null;
      } finally {
        await sql.end();
      }
    })
    .toBe(7);
  await page.reload();
  await expect(form.getByTestId('agent-code-per-day')).toHaveValue('7');
  await expect(form.getByTestId('agent-code-idle')).toHaveValue('45');
});

test('«Nazoratda» stands in the code’s row and cannot be chosen yet', async ({ page }) => {
  await login(page);
  await page.goto('/suhbatlar/ai/huquqlar');
  const row = page.locator('[data-testid="agent-right"][data-right="open_code"]');
  const later = row.locator('option[value="later:nazoratda"]');
  await expect(later).toHaveCount(1);
  await expect(later).toBeDisabled();
  await expect(later).toContainText(ru.holat.nazoratda!);
  await expect(row.locator('option[value="nazoratda"]')).toHaveCount(0);
  await fitsThePhone(page);
});

test('cleanup: the settings are what they were', async () => {
  await restore();
  const sql = database();
  try {
    const now = await sql<Row[]>`SELECT key FROM settings WHERE key = ANY(${KEYS})`;
    expect(now.length).toBe(saved.length);
  } finally {
    await sql.end();
  }
});
