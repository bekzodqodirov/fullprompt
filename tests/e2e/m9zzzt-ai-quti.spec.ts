import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * Stage 3a §4.6 — what only a browser can show of «AI qutisi»:
 *
 *  1. «Kim javob beradi»: the switch to topics is refused in words while a chosen person has no Telegram, nothing is
 *     saved, and the same press goes through once he is linked;
 *  2. the pair's inbox: five chips with true counts, one question under its kind;
 *  3. the colleague (the VED — he cannot open the AI page) finds his question from «Bugun», reads the customer's words
 *     with the money hidden, answers, and his «Bugun» row is gone;
 *  4. cleanup, a FINAL TEST (#183): agent_config, the designations, the settings and the link are CONFIGURATION. The
 *     same restore runs in afterAll as a net, because a serial run skips the final test once an earlier one fails.
 *
 * The whole file runs in Russian on the 360 px phone; no model key is here, so no run writes a reply.
 */

const OWNER = '+998900000001';
const SELLER = '+998900000009';
const VED = '+998900000004';
const PASSWORD = 'demo1234';
const runId = String(Date.now()).slice(-6);
const tag = runId.replace(/\d/g, (d) => 'abcdefghij'[Number(d)]!);
const PEER = `85${runId}`;
const SETTING_KEYS = ['agent_routing', 'agent_case_open_cap', 'agent_complaint_remind_minutes', 'agent_takeover_ask', 'agent_seller_price_days'];

const ru = JSON.parse(readFileSync('messages/ru.json', 'utf8')) as {
  agentAi: { errors: Record<string, string> };
};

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
  expect(await page.evaluate(() => document.documentElement.clientWidth)).toBe(360);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
}

type Row = Record<string, unknown>;
let before: { config: Row; settings: Row[]; designations: Row[]; links: Row[] } | null = null;
let vedId = '';
let sellerId = '';
let caseId = '';
let restored = false;

test.beforeAll(async () => {
  const sql = database();
  try {
    const [ved] = await sql<{ id: string }[]>`SELECT id FROM users WHERE phone = ${VED}`;
    const [seller] = await sql<{ id: string }[]>`SELECT id FROM users WHERE phone = ${SELLER}`;
    vedId = ved!.id;
    sellerId = seller!.id;
    const [config] = await sql<Row[]>`SELECT * FROM agent_config WHERE id = 1`;
    before = {
      config: config!,
      settings: await sql<Row[]>`SELECT key, value::text AS value FROM settings WHERE key IN ${sql(SETTING_KEYS)}`,
      designations: await sql<Row[]>`SELECT * FROM agent_designations`,
      links: await sql<Row[]>`SELECT * FROM telegram_links WHERE user_id = ${vedId}`,
    };
    // The agent runs: a question is answered only while it does (case-answer `caseAnswerable`).
    await sql`
      UPDATE agent_config SET owner_user_id = ${sellerId}, mode = 'shadow', session_exclusive_at = now(), session_exclusive_by = ${sellerId}
       WHERE id = 1`;
    await sql`DELETE FROM settings WHERE key IN ${sql(SETTING_KEYS)}`;
    await sql`DELETE FROM agent_designations`;
    await sql`DELETE FROM telegram_links WHERE user_id = ${vedId}`;
    await sql`INSERT INTO agent_designations (topic, user_id, rank) VALUES ('customs', ${vedId}, 1)`;
    const [c] = await sql<{ id: string }[]>`
      INSERT INTO agent_cases (manager_user_id, peer_id, kind, topic, status, question, anchor_tg_message_id, dedupe_key, carded_at)
      VALUES (${sellerId}, ${PEER}::bigint, 'question', 'customs', 'open', ${`Rastamojka 1 200 $ chiqadimi (sinov ${tag})?`},
              ${`9${runId}`}::bigint, ${`q:e2e-${PEER}`}, now())
      RETURNING id`;
    caseId = c!.id;
    await sql`
      INSERT INTO agent_case_routes (id, case_id, user_id, step, notify_after, notified_at)
      VALUES (gen_random_uuid(), ${caseId}, ${vedId}, 'first', now(), now())`;
  } finally {
    await sql.end();
  }
});

async function routing(): Promise<string | null> {
  const sql = database();
  try {
    const [r] = await sql<{ value: string }[]>`SELECT value #>> '{}' AS value FROM settings WHERE key = 'agent_routing'`;
    return r?.value ?? null;
  } finally {
    await sql.end();
  }
}

test('«Kim javob beradi»: a topic whose person has no Telegram stops the switch, in words', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai?bolim=kimga');
  await expect(page.getByTestId('agent-kimga-no-chat').first()).toBeVisible();
  await fitsThePhone(page);
  await page.getByTestId('agent-ask-routing').selectOption('topics');
  await expect(page.getByTestId('agent-ask-blocked')).toBeVisible();
  await page.getByTestId('agent-ask-save').click();
  await expect(page.getByTestId('agent-ask').getByTestId('agent-error')).toContainText(ru.agentAi.errors.topic_unreachable!.split('{')[0]!.trim());
  expect(await routing()).toBeNull();
  await fitsThePhone(page);

  const sql = database();
  try {
    await sql`INSERT INTO telegram_links (id, user_id, telegram_chat_id, status) VALUES (gen_random_uuid(), ${vedId}, ${`85${runId}`}, 'linked')`;
  } finally {
    await sql.end();
  }
  await page.reload();
  await expect(page.getByTestId('agent-kimga-no-chat')).toHaveCount(0);
  await page.getByTestId('agent-ask-routing').selectOption('topics');
  await page.getByTestId('agent-ask-save').click();
  await expect.poll(routing).toBe('topics');
});

test('the pair’s inbox: five chips, true counts, the question under its own kind', async ({ page }) => {
  await login(page, SELLER);
  await page.goto('/suhbatlar/ai?bolim=quti');
  for (const kind of ['savol', 'ruxsat', 'shikoyat', 'tekshiruv', 'signal']) {
    await expect(page.getByTestId(`agent-inbox-chip-${kind}`)).toContainText(/\d/u);
  }
  await expect(page.getByTestId('agent-inbox-savol')).toContainText(tag);
  await fitsThePhone(page);
  // The chip narrows, and an empty kind says so in words instead of drawing a blank page.
  await page.getByTestId('agent-inbox-chip-shikoyat').click();
  await expect(page).toHaveURL(/tur=shikoyat/u);
  await expect(page.getByTestId('agent-inbox-savol')).toHaveCount(0);
});

test('the colleague: «Bugun» → his question, the money hidden → answered → nothing left', async ({ page }) => {
  await login(page, VED);
  await page.goto('/bugun');
  await page.getByTestId('day-ai-questions').click();
  await expect(page).toHaveURL(/\/ai-savollar$/u);
  const card = page.getByTestId('my-question').filter({ hasText: tag });
  await expect(card).toBeVisible();
  await expect(card).not.toContainText('1 200');
  await fitsThePhone(page);
  await card.getByTestId('my-question-text').fill('Ha, hujjat bo‘lsa chiqadi.');
  await card.getByTestId('my-question-send').click();
  await expect
    .poll(async () => {
      const sql = database();
      try {
        const [r] = await sql<{ who: string | null }[]>`SELECT answered_by AS who FROM agent_cases WHERE id = ${caseId}`;
        return r!.who;
      } finally {
        await sql.end();
      }
    })
    .toBe(vedId);
  await page.goto('/bugun');
  await expect(page.getByTestId('day-ai-questions')).toHaveCount(0);
  // The AI's own page is not his: the door sends him home, it does not open.
  await page.goto('/suhbatlar/ai?bolim=quti');
  await expect(page.getByTestId('agent-inbox')).toHaveCount(0);
});

async function restore() {
  if (restored || !before) return;
  const sql = database();
  try {
    const was = before;
    await sql`
      UPDATE agent_config SET owner_user_id = ${(was.config.owner_user_id as string | null) ?? null}, mode = ${was.config.mode as string},
             session_exclusive_at = ${(was.config.session_exclusive_at as Date | null) ?? null},
             session_exclusive_by = ${(was.config.session_exclusive_by as string | null) ?? null}
       WHERE id = 1`;
    await sql`DELETE FROM settings WHERE key IN ${sql(SETTING_KEYS)}`;
    for (const s of was.settings) await sql`INSERT INTO settings (key, value) VALUES (${s.key as string}, ${s.value as string}::text::jsonb)`;
    await sql`DELETE FROM agent_designations`;
    for (const d of was.designations) await sql`INSERT INTO agent_designations ${sql(d as never)}`;
    await sql`DELETE FROM telegram_links WHERE user_id = ${vedId}`;
    for (const l of was.links) await sql`INSERT INTO telegram_links ${sql(l as never)}`;
    await sql`DELETE FROM agent_cases WHERE peer_id = ${PEER}::bigint`;
    await sql`DELETE FROM agent_runs WHERE peer_id = ${PEER}::bigint`;
    await sql`DELETE FROM agent_conversation_record WHERE peer_id = ${PEER}::bigint`;
    await sql`DELETE FROM agent_conversations WHERE peer_id = ${PEER}::bigint`;
    await sql`DELETE FROM notifications WHERE type LIKE 'Agent%' AND (payload->>'caseId' = ${caseId} OR payload->>'peerId' = ${PEER})`;
    restored = true;
  } finally {
    await sql.end();
  }
}

test.afterAll(async () => {
  await restore();
});

test('cleanup: the configuration is back as it was, and the fixture rows are gone', async () => {
  expect(before).not.toBeNull();
  await restore();
  const sql = database();
  try {
    const [config] = await sql<Row[]>`SELECT owner_user_id, mode FROM agent_config WHERE id = 1`;
    expect(config).toEqual({ owner_user_id: before!.config.owner_user_id, mode: before!.config.mode });
    const settings = await sql<Row[]>`SELECT key FROM settings WHERE key IN ${sql(SETTING_KEYS)}`;
    expect(settings.map((s) => s.key).sort()).toEqual(before!.settings.map((s) => s.key).sort());
    const [left] = await sql<{ d: number; c: number; l: number }[]>`
      SELECT (SELECT count(*) FROM agent_designations)::int AS d,
             (SELECT count(*) FROM agent_cases WHERE peer_id = ${PEER}::bigint)::int AS c,
             (SELECT count(*) FROM telegram_links WHERE user_id = ${vedId})::int AS l`;
    expect(left).toEqual({ d: before!.designations.length, c: 0, l: before!.links.length });
  } finally {
    await sql.end();
  }
});
