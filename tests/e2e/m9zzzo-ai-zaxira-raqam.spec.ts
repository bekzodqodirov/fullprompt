import { mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * «Raqam holati» and «Zaxira raqam» on the AI page (stage 7 P3, P4) — what only a browser can show:
 *
 *  1. the number Telegram limited says what to do in words; the owner types the day he read on the phone and the page
 *     says until when the number writes to nobody first;
 *  2. the owner names the reserve, chooses its slow start and notes that he looked at the phone — and there is NO
 *     button that moves the AI there: the page says what still stands before it. Measured at 360 px in Russian;
 *  3. cleanup, a FINAL TEST (#183): agent_config and agent_accounts are CONFIGURATION; afterAll is its net.
 */

const OWNER = '+998900000001';
const PASSWORD = 'demo1234';
const runId = String(Date.now()).slice(-6);

interface Bundle {
  agentAi: {
    account: { state: Record<string, string>; step: Record<string, string>; quietUntil: string };
    reserve: { need: Record<string, string>; neverChecked: string; checkedToday: string };
    errors: { bad_ramp: string };
  };
}
const ru = (JSON.parse(readFileSync('messages/ru.json', 'utf8')) as Bundle).agentAi;

test.describe.configure({ mode: 'serial' });

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required for this spec’s fixture and cleanup');
  return postgres(url, { max: 1, onnotice: () => {} });
}

async function openPage(page: Page) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(OWNER);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
  await page.goto('/suhbatlar/ai?bolim=sozlamalar');
}

async function fitsThePhone(page: Page) {
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  expect(await page.evaluate(() => document.documentElement.clientWidth)).toBe(360);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
}

type Row = Record<string, unknown>;
let config: Row | null = null;
let kept: Row[] = [];
let mainAccount = '';
let reserveAccount = '';
let reserveId = '';
let restored = false;

test.beforeAll(async () => {
  const sql = database();
  try {
    const [row] = await sql<Row[]>`SELECT * FROM agent_config WHERE id = 1`;
    config = row!;
    kept = await sql<Row[]>`SELECT * FROM agent_accounts`;
    await sql`DELETE FROM agent_accounts`;
    // Two demo people who hold no Telegram account of their own in the seed.
    const account = async (phone: string, n: number) => {
      const [u] = await sql<{ id: string }[]>`SELECT id FROM users WHERE phone = ${phone}`;
      const [a] = await sql<{ id: string }[]>`
        INSERT INTO tg_accounts (manager_user_id, tg_phone, session_enc, status, work_account, last_seen_at, tg_username, tg_username_checked_at)
        VALUES (${u!.id}, ${`+99891${n}${runId}`}, 'v1.x.y.z', 'active', true, now(), ${`e2e_${n}_${runId}`}, now())
        RETURNING id`;
      return { user: u!.id, account: a!.id };
    };
    const main = await account('+998900000009', 1);
    const reserve = await account('+998900000003', 2);
    mainAccount = main.account;
    reserveAccount = reserve.account;
    reserveId = reserve.user;
    await sql`UPDATE agent_config SET owner_user_id = ${main.user}, mode = 'off' WHERE id = 1`;
    await sql`
      INSERT INTO tg_account_guard (account_id, paused_at, paused_kind, pause_reason)
      VALUES (${mainAccount}, now(), 'peer_flood', 'PEER_FLOOD')`;
  } finally {
    await sql.end();
  }
});

test('a limited number says what to do, and keeps the day read on the phone', async ({ page }) => {
  await openPage(page);
  const box = page.getByTestId('agent-account');
  await expect(box).toHaveAttribute('data-state', 'limited');
  await expect(page.getByTestId('agent-account-now')).toContainText(ru.account.state.limited!);
  await expect(box).toContainText(ru.account.step.limited!);

  const day = (n: number) => new Date(Date.now() + 5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
  await page.getByTestId('agent-account-state').selectOption('limited');
  await page.getByTestId('agent-account-until').fill(day(3));
  await page.getByTestId('agent-account-save').click();
  await expect(page.getByTestId('agent-account-quiet-until')).toHaveText(
    ru.account.quietUntil.replace('{day}', day(10).split('-').reverse().join('.')),
  );
  await fitsThePhone(page);
});

test('the reserve is named, watched, and the AI moves to it only after a second «yes»', async ({ page }) => {
  await openPage(page);
  const box = page.getByTestId('agent-reserve');
  await expect(page.getByTestId('agent-reserve-needs')).toContainText(ru.reserve.need.no_reserve!);
  await page.getByTestId('agent-reserve-pick').selectOption(reserveId);
  await page.getByTestId('agent-reserve-save').click();
  await expect(page.getByTestId('agent-reserve-age')).toHaveText(ru.reserve.neverChecked);

  await page.getByTestId('agent-reserve-ramp').fill('500');
  await page.getByTestId('agent-reserve-ramp-save').click();
  await expect(box).toContainText(ru.errors.bad_ramp.replace('{max}', '80'));
  await page.getByTestId('agent-reserve-ramp').fill('25');
  await page.getByTestId('agent-reserve-ramp-save').click();
  await expect(page.getByTestId('agent-reserve-ramp-save')).toHaveCount(0);
  await page.getByTestId('agent-reserve-checked').click();
  await expect(page.getByTestId('agent-reserve-age')).toHaveText(ru.reserve.checkedToday);

  // A healthy reserve: nothing is missing, and the press asks before it does anything.
  await expect(page.getByTestId('agent-reserve-needs')).toHaveCount(0);
  let asked = '';
  page.once('dialog', (d) => {
    asked = d.message();
    void d.dismiss();
  });
  await page.getByTestId('agent-reserve-switch').click();
  expect(asked).toContain('25');
  await expect(page.getByTestId('agent-reserve-pick')).toHaveValue(reserveId);
  await fitsThePhone(page);
  if (process.env.SHOTS) {
    mkdirSync(process.env.SHOTS, { recursive: true });
    await page.getByTestId('agent-account').screenshot({ path: `${process.env.SHOTS}/holat.png` });
    await box.screenshot({ path: `${process.env.SHOTS}/zaxira.png` });
  }

  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('agent-reserve-switch').click();
  await expect(page.getByTestId('agent-reserve-switch')).toHaveCount(0);
  await expect(page.getByTestId('agent-reserve-pick')).toHaveValue('');
  const sql = database();
  try {
    const [now] = await sql`SELECT owner_user_id, mode FROM agent_config WHERE id = 1`;
    expect(now).toMatchObject({ owner_user_id: reserveId, mode: 'off' });
  } finally {
    await sql.end();
  }
});

async function restore() {
  if (restored || !config) return;
  const sql = database();
  try {
    await sql.begin(async (tx) => {
      await tx`UPDATE agent_config SET ${tx({ owner_user_id: config!.owner_user_id, mode: config!.mode } as Record<string, string>)} WHERE id = 1`;
      await tx`DELETE FROM agent_accounts`;
      for (const r of kept) await tx`INSERT INTO agent_accounts ${tx(r as Record<string, string>)}`;
      await tx`DELETE FROM tg_accounts WHERE id IN ${tx([mainAccount, reserveAccount])}`;
    });
    restored = true;
  } finally {
    await sql.end();
  }
}

test('cleanup: the AI’s number and its reserve are as they were', async () => {
  await restore();
  expect(restored).toBe(true);
});

test.afterAll(restore);
