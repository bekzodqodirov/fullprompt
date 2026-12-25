import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * The AI as an employee (stage 9 P1 and stage 5 P5) — what only a browser can show:
 *
 *  1. «AI ko'rsatkichlari» opened by the owner with one conversation behind it: every share is said as «little data»
 *     and never as a percent, the cost is there for a reader of the company's money, and the page fits the phone;
 *  2. the same page opened by the account's holder, a seller: the same figures and no cost block at all;
 *  3. «AI mijozlari kimniki» — the KPI of the seat shown and not paid, then the clients the company's own: each choice
 *     is pressed on its page and read on /hodimlar, on the seat's own card;
 *  4. «since version N»: one press measures the AI from the day its rules changed, and the figures the later stages
 *     brought are drawn under it; the broadcast's «wrote to the AI» box keeps its tick after «apply»;
 *  5. cleanup, a FINAL TEST (#183): the choices, the seat and agent_config are CONFIGURATION every later spec reads —
 *     put back exactly. The same restore runs in afterAll as a net, because a serial run skips the final test once an
 *     earlier one fails.
 *
 * The demo seller plays the seat: m1-receive took cargo of the client that is his in this month, so his card on
 * /hodimlar carries a KPI line. Figures belong to whatever the suite left before, so words are asserted, never digits.
 */

const OWNER = '+998900000001';
const SELLER = '+998900000009';
const PASSWORD = 'demo1234';
const runId = String(Date.now()).slice(-6);
const PEER = `88${runId}`;
const KEYS = ['agent_seat_user_id', 'agent_won_ownership', 'agent_seat_pay', 'agent_big_customer_m3_month'];

interface Bundle {
  agentAi: { korsatkich: { thin: string } };
  hodimlar: { seatCompany: string; seatShown: string; seatShownOpen: string };
}
// Russian is what the demo people read (their stored locale; ru is also the default).
const ru = JSON.parse(readFileSync('messages/ru.json', 'utf8')) as Bundle;
const before = (sentence: string) => sentence.split('{')[0]!.trim();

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

async function fits(page: Page) {
  const { doc, view } = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    view: document.documentElement.clientWidth,
  }));
  expect(doc).toBeLessThanOrEqual(view);
}

type Row = Record<string, unknown>;
let config: Row | null = null;
let settings: { key: string; value: string }[] = [];
let sellerId = '';
let sellerName = '';
let versionId = 0;
let restored = false;

test.beforeAll(async () => {
  const sql = database();
  try {
    const [row] = await sql<Row[]>`SELECT * FROM agent_config WHERE id = 1`;
    if (!row) throw new Error('agent_config is missing — is 0138 applied?');
    settings = await sql<{ key: string; value: string }[]>`SELECT key, value::text AS value FROM settings WHERE key IN ${sql(KEYS)}`;
    config = row;
    const [seller] = await sql<{ id: string; name: string }[]>`SELECT id, full_name AS name FROM users WHERE phone = ${SELLER}`;
    sellerId = seller!.id;
    sellerName = seller!.name;
    const [client] = await sql<{ id: string }[]>`SELECT id FROM clients WHERE client_code = 'GS777'`;
    // The mode stays as it is: nothing here needs the agent to run.
    await sql`UPDATE agent_config SET owner_user_id = ${sellerId} WHERE id = 1`;
    await sql`
      INSERT INTO settings (key, value) VALUES ('agent_seat_user_id', to_jsonb(${sellerId}::text))
      ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
    const parts = { rules: runId, lessons: 'e', facts: 'e', rights: 'e', models: 'e' };
    const [version] = await sql<{ id: number }[]>`
      INSERT INTO agent_versions (digest, parts, first_seen_at)
      VALUES (${`e2e-${runId}`}, ${sql.json(parts)}, now()) RETURNING id`;
    versionId = version!.id;
    // One customer line and the reply that reached him.
    await sql`
      INSERT INTO tg_messages (manager_user_id, peer_id, tg_message_id, direction, body, sent_at, client_id)
      VALUES (${sellerId}, ${PEER}::bigint, 1, 'in', 'Salom', now() - interval '2 seconds', ${client!.id})`;
    const [draft] = await sql<{ id: string }[]>`
      INSERT INTO agent_drafts (manager_user_id, peer_id, client_id, anchor_tg_message_id, proposed_body, status, decided_at, decided_by)
      VALUES (${sellerId}, ${PEER}::bigint, ${client!.id}, 1, 'Salom!', 'approved', now(), ${sellerId}) RETURNING id`;
    await sql`
      INSERT INTO agent_outbox (draft_id, manager_user_id, peer_id, client_id, body, random_id, answers_tg_message_id,
                                tg_message_id, status, sent_at, queued_by)
      VALUES (${draft!.id}, ${sellerId}, ${PEER}::bigint, ${client!.id}, 'Salom!', ${`88${runId}`}::bigint, 1, 2, 'sent', now(), ${sellerId})`;
  } finally {
    await sql.end();
  }
});

test('the owner reads the AI’s figures: too few chats are said in words, never as a percent', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai');
  await page.getByTestId('agent-kpi-door').click();
  await expect(page).toHaveURL(/\/suhbatlar\/ai\/korsatkichlar/);
  await expect(page.getByTestId('kpi-days')).toBeVisible();
  const talk = page.getByTestId('kpi-talk');
  await expect(talk.getByTestId('kpi-thin').first()).toContainText(before(ru.agentAi.korsatkich.thin));
  await expect(talk).not.toContainText('%');
  for (const block of ['kpi-funnel', 'kpi-results', 'kpi-quality', 'kpi-cost']) {
    await expect(page.getByTestId(block)).toBeVisible();
  }
  await expect(page.getByTestId('kpi-cost')).toContainText('÷');
  await fits(page);
  await page.getByTestId('kpi-davr-bu-hafta').click();
  await expect(page.getByTestId('kpi-davr-bu-hafta')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('kpi-talk')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await fits(page);
});

test('the account’s holder reads the same figures, and no cost', async ({ page }) => {
  await login(page, SELLER);
  await page.goto('/suhbatlar/ai/korsatkichlar');
  await expect(page.getByTestId('kpi-talk')).toBeVisible();
  await expect(page.getByTestId('kpi-cost')).toHaveCount(0);
  await fits(page);
});

test('since a version: one press starts the period on its day, and the newer figures are under it', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai/korsatkichlar');
  const versions = page.getByTestId('kpi-versions');
  await expect(versions).not.toHaveAttribute('open');
  await versions.locator('summary').click();
  await page.getByTestId(`kpi-v-${versionId}`).click();
  await expect(page).toHaveURL(new RegExp(`v=${versionId}$`));
  await expect(page.getByTestId(`kpi-v-${versionId}`)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('[data-testid^="kpi-davr-"][aria-current]')).toHaveCount(0);
  for (const block of ['kpi-told', 'kpi-files', 'kpi-handed', 'kpi-uses']) {
    await expect(page.getByTestId(block)).toBeVisible();
  }
  await fits(page);
});

test('a broadcast to those who wrote to the AI: the box stays ticked and the page fits', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/admin/xabarlar');
  await page.getByTestId('broadcast-wrote-ai').check();
  await page.getByTestId('broadcast-audience').locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/aiga=1/);
  await expect(page.getByTestId('broadcast-wrote-ai')).toBeChecked();
  await fits(page);
});

test('whose the AI’s clients are: each choice pressed on its page is what /hodimlar says', async ({ page }) => {
  const seatCard = page.getByTestId('staff-card').filter({ hasText: sellerName });
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai/egalik');
  await expect(page.getByTestId('egalik-seat')).toContainText(sellerName);
  await fits(page);

  const choose = async (testid: string) => {
    await page.goto('/suhbatlar/ai/egalik');
    await page.getByTestId(testid).check();
    await page.getByTestId('egalik-save').click();
    // «Saqlash» is grey WHILE it saves too, and a reload then cuts the save short: the choice opens again only once the
    // answer is in, and a page that re-read what was stored has nothing left to save.
    await expect(page.getByTestId('egalik-save')).toBeDisabled();
    await expect(page.getByTestId(testid)).toBeEnabled();
    await expect(page.getByTestId('egalik-save')).toBeDisabled();
    await page.reload();
    await expect(page.getByTestId(testid)).toBeChecked();
  };

  // The page opens on the last CLOSED month; m1's cargo came in this one (the Tashkent month, as the page counts it).
  const thisMonth = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 7);

  await choose('egalik-pay-shown');
  await page.goto(`/hodimlar?oy=${thisMonth}`);
  await expect(seatCard.getByTestId('staff-seat')).toBeVisible();
  await expect(seatCard.getByTestId('staff-kpi-seat')).toHaveText(
    new RegExp(`^(${before(ru.hodimlar.seatShown)}|${ru.hodimlar.seatShownOpen})`),
  );
  await fits(page);

  await choose('egalik-mode-company');
  await page.goto(`/hodimlar?oy=${thisMonth}`);
  await expect(seatCard.getByTestId('staff-kpi-seat')).toHaveText(ru.hodimlar.seatCompany);
  await fits(page);

  // Nobody is chosen for the hand-over here, and the page says so before the choice is saved.
  await page.goto('/suhbatlar/ai/egalik');
  await page.getByTestId('egalik-mode-handover').check();
  await expect(page.getByTestId('egalik-rota-empty')).toBeVisible();
  await fits(page);
});

async function restore() {
  if (restored || !config) return;
  const sql = database();
  try {
    await sql`UPDATE agent_config SET owner_user_id = ${(config.owner_user_id as string | null) ?? null} WHERE id = 1`;
    await sql`DELETE FROM settings WHERE key IN ${sql(KEYS)}`;
    for (const { key, value } of settings) await sql`INSERT INTO settings (key, value) VALUES (${key}, ${value}::text::jsonb)`;
    await sql`DELETE FROM agent_versions WHERE id = ${versionId}`;
    await sql`DELETE FROM agent_outbox WHERE peer_id = ${PEER}::bigint`;
    await sql`DELETE FROM agent_drafts WHERE peer_id = ${PEER}::bigint`;
    await sql`DELETE FROM tg_messages WHERE peer_id = ${PEER}::bigint`;
    restored = true;
  } finally {
    await sql.end();
  }
}

test.afterAll(async () => {
  await restore();
});

test('cleanup: the choices, the seat and the holder are back as they were', async () => {
  expect(config).not.toBeNull();
  await restore();
  const sql = database();
  try {
    const [row] = await sql<Row[]>`SELECT * FROM agent_config WHERE id = 1`;
    expect(String(row!.owner_user_id)).toBe(String(config!.owner_user_id));
    const now = await sql<{ key: string; value: string }[]>`SELECT key, value::text AS value FROM settings WHERE key IN ${sql(KEYS)}`;
    const sorted = (rows: { key: string; value: string }[]) => rows.map((r) => `${r.key}=${r.value}`).sort();
    expect(sorted(now)).toEqual(sorted(settings));
  } finally {
    await sql.end();
  }
});
