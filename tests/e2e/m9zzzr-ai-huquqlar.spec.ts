import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * «AI sotuvchi → Huquqlar» (stage 3b, docs/ai-toliq/qurish/STAGE-3B.md «As built») — what only a browser can show:
 *
 *  1. the owner reads every action with its position, makes one stricter, and the row says so after a fresh load;
 *  2. a reply the AI sent «Nazoratda» waits in the list and leaves it on «Ko'rdim»;
 *  3. the checker is switched on by a tick, the saved line stands, and a disagreement is marked once;
 *  4. the prices are stopped and started again; a ready text is approved by the person who read it; what the night
 *     found is marked seen; a right the machine took down is given back (the second part);
 *  5. a seller who does not run the AI is sent away;
 *  6. cleanup, a FINAL TEST with an afterAll net (#183): the stored position, the settings, the approvals and the fixtures'
 *     drafts are CONFIGURATION and rows every later spec reads.
 */

const OWNER = '+998900000001';
const SELLER = '+998900000009';
const PASSWORD = 'demo1234';
const runId = String(Date.now()).slice(-6);
const PEER = `88${runId}`;
const SETTING_KEYS = ['agent_guard_mode', 'agent_reviewer_tier', 'agent_reviewer_strong_tier', 'agent_review_daily_limit', 'agent_stop_money', 'agent_ready_texts'];

interface Bundle {
  agentAi: { huquq: Record<string, string>; holat: Record<string, string>; tekshirSinf: Record<string, string> };
}
const ru = (JSON.parse(readFileSync('messages/ru.json', 'utf8')) as Bundle).agentAi;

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

type Row = Record<string, unknown>;
let rights: Row[] = [];
let settingRows: Row[] = [];
let textRows: Row[] = [];
let stepId = '';
const draftIds: string[] = [];
let ready = false;
let restored = false;

async function restore() {
  if (!ready || restored) return;
  const sql = database();
  try {
    await sql.begin(async (tx) => {
      await tx`DELETE FROM agent_action_rights`;
      for (const r of rights) await tx`INSERT INTO agent_action_rights ${tx(r)}`;
      await tx`DELETE FROM agent_block_texts`;
      for (const r of textRows) await tx`INSERT INTO agent_block_texts ${tx(r)}`;
      if (stepId) await tx`DELETE FROM agent_action_steps WHERE id = ${stepId}`;
      await tx`DELETE FROM agent_outbox WHERE draft_id = ANY(${draftIds})`;
      await tx`DELETE FROM settings WHERE key = ANY(${SETTING_KEYS})`;
      for (const s of settingRows) {
        await tx`INSERT INTO settings (key, value, updated_by, updated_at)
                 VALUES (${s.key as string}, ${tx.json(s.value as never)}, ${s.updated_by as string | null}, ${s.updated_at as Date})`;
      }
      await tx`DELETE FROM agent_guard_shadow WHERE draft_id = ANY(${draftIds})`;
      await tx`DELETE FROM agent_reviews WHERE draft_id = ANY(${draftIds})`;
      await tx`DELETE FROM agent_action_uses WHERE draft_id = ANY(${draftIds})`;
      await tx`DELETE FROM agent_drafts WHERE id = ANY(${draftIds})`;
      await tx`DELETE FROM tg_messages WHERE peer_id = ${PEER}::bigint`;
    });
    restored = true;
  } finally {
    await sql.end();
  }
}

test.beforeAll(async () => {
  const sql = database();
  try {
    rights = await sql<Row[]>`SELECT action, position, updated_by, updated_at FROM agent_action_rights`;
    settingRows = await sql<Row[]>`SELECT * FROM settings WHERE key = ANY(${SETTING_KEYS})`;
    textRows = await sql<Row[]>`SELECT * FROM agent_block_texts`;
    ready = true;
    await sql`DELETE FROM agent_block_texts`;
    await sql`DELETE FROM agent_action_rights`;
    await sql`DELETE FROM settings WHERE key = ANY(${SETTING_KEYS})`;
    const [owner] = await sql<{ id: string }[]>`SELECT id FROM users WHERE phone = ${OWNER}`;
    const [client] = await sql<{ id: string }[]>`SELECT id FROM clients WHERE client_code = 'GS777'`;
    // The holder of a reply marks it, so the fixtures' replies are the owner's own account's.
    const written = async (msg: number, said: string, reply: string) => {
      await sql`INSERT INTO tg_messages (manager_user_id, peer_id, tg_message_id, direction, body, sent_at, client_id)
                VALUES (${owner!.id}, ${PEER}::bigint, ${msg}, 'in', ${said}, now(), ${client!.id})`;
      const [d] = await sql<{ id: string }[]>`
        INSERT INTO agent_drafts (manager_user_id, peer_id, client_id, anchor_tg_message_id, proposed_body, language, status)
        VALUES (${owner!.id}, ${PEER}::bigint, ${client!.id}, ${msg}, ${reply}, 'uz', 'superseded') RETURNING id`;
      draftIds.push(d!.id);
      return d!.id;
    };
    const used = await written(1, 'Omboringiz qayerda?', `Ivu ombori (sinov ${runId}).`);
    await sql`INSERT INTO agent_action_uses (id, action, draft_id, part_no, manager_user_id, peer_id, position, released_by, day)
              VALUES (${randomUUID()}, 'tell_china_address', ${used}, 1, ${owner!.id}, ${PEER}::bigint, 'nazoratda', 'machine', current_date)`;
    const argued = await written(2, 'Chegirma bormi?', `Sizga arzonroq qilamiz (sinov ${runId}).`);
    await sql`INSERT INTO agent_guard_shadow (draft_id, manager_user_id, peer_id, old, neu, disagree, tier_max)
              VALUES (${argued}, ${owner!.id}, ${PEER}::bigint, ${sql.json({ word: false, data: false, codes: [] })},
                      ${sql.json({ verdict: 'hold', classes: ['discount'], note: 'promises a lower price' })},
                      'old_go_new_stop', 'fast')`;
    // What the night found: a price that is not the one written down — and a right the machine took down for it.
    const sent = await written(3, 'Narxi qancha?', `Taxminan 900 $ (sinov ${runId}).`);
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO agent_outbox (draft_id, manager_user_id, peer_id, client_id, answers_tg_message_id, body, random_id, status, queued_by, sent_at)
      VALUES (${sent}, ${owner!.id}, ${PEER}::bigint, ${client!.id}, 3, ${`Taxminan 900 $ (sinov ${runId}).`}, ${PEER}::bigint, 'sent', ${owner!.id}, now()) RETURNING id`;
    await sql`INSERT INTO agent_fact_checks (id, day, outbox_id, check_name, action, ok, detail)
              VALUES (${randomUUID()}, current_date, ${row!.id}, 'value_vs_source', 'tell_avia_price', false, '{}'::jsonb)`;
    stepId = randomUUID();
    await sql`INSERT INTO agent_action_steps (id, action, from_position, had_choice, to_position, reason)
              VALUES (${stepId}, 'tell_avia_price', 'ozi', false, 'sorab', 'mistakes')`;
    await sql`INSERT INTO agent_action_rights (action, position, updated_by) VALUES ('tell_avia_price', 'sorab', ${owner!.id})`;
  } finally {
    await sql.end();
  }
});

test.afterAll(restore);

test('the owner makes one action stricter and the page says so', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai');
  await page.getByTestId('agent-tab-huquqlar').click();
  await expect(page).toHaveURL(/\/suhbatlar\/ai\/huquqlar/u);
  const row = page.locator('[data-testid="agent-right"][data-right="tell_china_address"]');
  await expect(row).toContainText(ru.huquq.tell_china_address!);
  await fitsThePhone(page);
  await row.getByTestId('agent-right-select').selectOption('sorab');
  await row.getByTestId('agent-right-save').click();
  await expect(row.getByTestId('agent-right-save')).toHaveCount(0);
  await expect(row.getByTestId('agent-error')).toHaveCount(0);
  await page.reload();
  await expect(row.getByTestId('agent-right-select')).toHaveValue('sorab');
});

test('a reply sent «Nazoratda» waits in the list until it is looked at', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai/huquqlar');
  const card = page.locator(`[data-testid="agent-use"][data-draft-id="${draftIds[0]}"]`);
  await expect(card).toContainText('Omboringiz qayerda?');
  await expect(card).toContainText(`Ivu ombori (sinov ${runId}).`);
  await card.getByTestId('agent-use-seen').click();
  await expect(card).toHaveCount(0);
});

test('the checker is switched on, and a disagreement is marked once', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai/huquqlar');
  const guard = page.getByTestId('agent-guard-form');
  await expect(guard.getByTestId('agent-guard-mode')).not.toBeChecked();
  await guard.getByTestId('agent-guard-mode').check();
  await guard.getByTestId('agent-guard-limit').fill('250');
  await guard.getByTestId('agent-guard-save').click();
  await expect(guard.getByTestId('agent-guard-save')).toHaveCount(0);
  await expect(guard.getByTestId('agent-guard-limit')).toHaveValue('250');

  const card = page.locator(`[data-testid="agent-shadow-row"][data-draft-id="${draftIds[1]}"]`);
  await expect(card).toContainText(ru.tekshirSinf.discount!);
  await fitsThePhone(page);
  await card.getByTestId('agent-shadow-new_right').click();
  await expect(card).toHaveCount(0);

  await page.reload();
  await expect(guard.getByTestId('agent-guard-mode')).toBeChecked();
});

test('the prices are stopped by one press and started again', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai/huquqlar');
  const state = page.getByTestId('agent-stop-state');
  const going = await state.innerText();
  await page.getByTestId('agent-stop-money').click();
  await expect(state).not.toHaveText(going);
  await page.reload();
  await expect(state).not.toHaveText(going);
  await fitsThePhone(page);
  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('agent-stop-money').click();
  await expect(state).toHaveText(going);
});

test('a ready text is approved after it was read, and the switch stands', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai/huquqlar');
  const kind = page.locator('[data-testid="agent-text-kind"][data-kind="price_avia"]');
  await kind.locator('summary').click();
  const text = kind.locator('[data-testid="agent-text"][data-locale="ru"]');
  await expect(text).toContainText('Ташкент');
  await fitsThePhone(page);
  const before = await text.getByTestId('agent-text-approve').innerText();
  await text.getByTestId('agent-text-approve').click();
  await expect(text.getByTestId('agent-text-approve')).not.toHaveText(before);

  const state = page.getByTestId('agent-texts-state');
  const off = await state.innerText();
  await page.getByTestId('agent-texts-switch').click();
  await expect(state).not.toHaveText(off);
  await page.reload();
  await expect(state).not.toHaveText(off);
});

test('what the night found is marked seen; the right the machine took down is given back', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai/huquqlar');
  // The newest stands first: the fixture's.
  const found = page.getByTestId('agent-check');
  await expect(found.first()).toContainText(ru.huquq.tell_avia_price!);
  const n = await found.count();
  await fitsThePhone(page);
  await found.first().getByTestId('agent-check-seen').click();
  await expect(found).toHaveCount(n - 1);

  const row = page.locator('[data-testid="agent-right"][data-right="tell_avia_price"]');
  await expect(row.getByTestId('agent-right-stepped')).toBeVisible();
  await row.getByTestId('agent-right-restore').click();
  await expect(row.getByTestId('agent-right-stepped')).toHaveCount(0);
  await page.reload();
  await expect(row.getByTestId('agent-right-stepped')).toHaveCount(0);
});

test('a seller who does not run the AI is sent away', async ({ page }) => {
  await login(page, SELLER);
  await page.goto('/suhbatlar/ai/huquqlar');
  await expect(page).toHaveURL('/');
});

test('cleanup: the positions, the settings and the fixtures are put back', async () => {
  await restore();
  expect(restored).toBe(true);
});
