import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * The AI sotuvchi's eyes (stage 2a, docs/ai-toliq/qurish/STAGE-2.md) — what only a browser can show:
 *
 *  1. under a customer's files the thread says what the AI read of one and that the program was NOT opened, inside a
 *     360 px phone with a sixty-character goods list; «Noto‘g‘ri» is offered on the read one alone and lands;
 *  2. the reading card on the AI page: a limit that is no number is refused with the typed value kept, a right one is
 *     still there after a reload;
 *  3. cleanup, a FINAL TEST (#183): the five settings are CONFIGURATION — put back exactly, the fixture deleted. The
 *     same restore runs in afterAll as a net.
 *
 * The switch is never ticked here: a ticked one would have the server's own worker read files, and there is no key.
 */

const OWNER = '+998900000001';
const SELLER = '+998900000009';
const PASSWORD = 'demo1234';
const runId = String(Date.now()).slice(-6);
const PEER = `87${runId}`;
const READ = randomUUID();
const PROGRAM = randomUUID();
const MESSAGE = randomUUID();
const KEYS = ['agent_read_files', 'agent_read_daily_limit', 'agent_read_heavy_daily_limit', 'agent_read_chat_daily_limit', 'agent_read_first_tier', 'agent_hear_voice', 'agent_voice_daily_minutes'];

test.describe.configure({ mode: 'serial' });

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required for this spec’s fixture and cleanup');
  return postgres(url, { max: 1, onnotice: () => {} });
}

let clientId = '';
let kept: { key: string; value: postgres.JSONValue }[] | null = null;

async function login(page: Page) {
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(OWNER);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

async function fitsThePhone(page: Page) {
  const [client, scroll] = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]);
  expect(client).toBe(360);
  expect(scroll).toBeLessThanOrEqual(360);
}

async function restore() {
  const sql = database();
  try {
    await sql`DELETE FROM agent_readings WHERE attachment_id IN (${READ}, ${PROGRAM})`;
    await sql`DELETE FROM attachments WHERE id IN (${READ}, ${PROGRAM})`;
    await sql`DELETE FROM tg_messages WHERE id = ${MESSAGE}`;
    if (kept) {
      await sql`DELETE FROM settings WHERE key IN ${sql(KEYS)}`;
      for (const row of kept) await sql`INSERT INTO settings (key, value) VALUES (${row.key}, ${sql.json(row.value)})`;
    }
  } finally {
    await sql.end();
  }
}

test.beforeAll(async () => {
  const sql = database();
  try {
    kept = [...(await sql<{ key: string; value: postgres.JSONValue }[]>`SELECT key, value FROM settings WHERE key IN ${sql(KEYS)}`)];
    const [seller] = await sql<{ id: string }[]>`SELECT id FROM users WHERE phone = ${SELLER}`;
    const [client] = await sql<{ id: string }[]>`SELECT id FROM clients WHERE client_code = 'GS102'`;
    clientId = client!.id;
    await sql`
      INSERT INTO tg_messages (id, manager_user_id, peer_id, tg_message_id, direction, body, sent_at, client_id, has_media)
      VALUES (${MESSAGE}, ${seller!.id}, ${PEER}::bigint, ${`9${runId}`}::bigint, 'in', 'Hujjatlar', now(), ${clientId}, true)`;
    for (const [id, name, type] of [
      [READ, 'packing.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      [PROGRAM, 'invoys.exe', 'application/octet-stream'],
    ] as const) {
      await sql`
        INSERT INTO attachments (id, entity_type, entity_id, kind, storage_key, file_name, content_type, size_bytes, uploaded_by)
        VALUES (${id}, 'tg_message', ${MESSAGE}, 'file', ${`e2e-eyes/${id}`}, ${name}, ${type}, 10, ${seller!.id})`;
    }
    const result = {
      paper: 'packing_list', summary: '', rows: [], totals: { cartons: 1250, grossKg: 12450.75, volumeM3: 105.125 }, dims: [],
      fromPlace: null, toPlace: null, invoiceTotal: null, currency: null, notes: null, flags: { rowsFull: false, cut: false, totalsDiffer: false },
    };
    // Read by the table reader: «Noto‘g‘ri» marks it and queues no second look (there is nothing for a model to add).
    await sql`
      INSERT INTO agent_readings (attachment_id, manager_user_id, peer_id, tg_message_id, sense, kind, status, reader, result, settled_at)
      VALUES (${READ}, ${seller!.id}, ${PEER}::bigint, ${`9${runId}`}::bigint, 'read', 'sheet', 'done', 'table', ${sql.json(result)}, now())`;
    await sql`
      INSERT INTO agent_readings (attachment_id, manager_user_id, peer_id, tg_message_id, sense, kind, status, reason, settled_at)
      VALUES (${PROGRAM}, ${seller!.id}, ${PEER}::bigint, ${`9${runId}`}::bigint, 'read', 'other', 'skipped', 'program', now())`;
  } finally {
    await sql.end();
  }
});

test.afterAll(restore);

test('the thread says what was read, and that the program was not opened', async ({ page }) => {
  await login(page);
  await page.goto(`/suhbatlar/${clientId}?hodim=all`);
  await expect(page.getByText('👁 packing list · 1250 karobka · 12450.75 kg · 105.125 m³')).toBeVisible();
  await expect(page.getByText(/👁 o‘qilmadi — .*dastur/u)).toBeVisible();
  await fitsThePhone(page);
  const mark = page.locator('[data-reading-bad]');
  await expect(mark).toHaveCount(1);
  await expect(async () => {
    if ((await mark.count()) > 0) await mark.click();
    await expect(mark).toHaveCount(0, { timeout: 3000 });
  }).toPass({ timeout: 20_000 });
  const sql = database();
  try {
    const rows = await sql<{ attachment_id: string; status: string }[]>`
      SELECT attachment_id, status FROM agent_readings WHERE tg_message_id = ${`9${runId}`}::bigint AND feedback = 'bad'`;
    expect([...rows]).toEqual([{ attachment_id: READ, status: 'done' }]);
  } finally {
    await sql.end();
  }
});

test('the reading card refuses a limit that is no number and keeps a right one', async ({ page }) => {
  await login(page);
  await page.goto('/suhbatlar/ai?bolim=sozlamalar');
  const form = page.getByTestId('agent-read-form');
  await expect(form).toBeVisible();
  await fitsThePhone(page);
  const day = form.locator('input#agent-read-day');
  await day.fill('ko‘p');
  await form.getByTestId('agent-read-save').click();
  await expect(form.getByRole('alert')).toBeVisible();
  await expect(day).toHaveValue('ko‘p');
  await day.fill('37');
  await form.getByTestId('agent-read-save').click();
  await expect(form.getByTestId('agent-read-save')).toBeDisabled();
  await page.reload();
  await expect(page.locator('input#agent-read-day')).toHaveValue('37');
});

test('cleanup — the settings and the fixture as they stood', async () => {
  await restore();
  const sql = database();
  try {
    const now = await sql`SELECT key, value FROM settings WHERE key IN ${sql(KEYS)} ORDER BY key`;
    expect([...now]).toEqual([...(kept ?? [])].sort((a, b) => a.key.localeCompare(b.key)));
  } finally {
    await sql.end();
  }
});
