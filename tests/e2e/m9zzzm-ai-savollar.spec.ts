import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * «AI sotuvchi → Savollar» (stage 1b P2, docs/ai-toliq/qurish/STAGE-1B-1C.md — the page's half of the AI's question
 * to a person) — what only a browser can show:
 *
 *  1. the account's holder (the demo seller, configured as the agent's account — a fact in agent_config, not a role)
 *     reads the question the AI put to him in the bot's own card words, writes his answer in the page's box and is
 *     told in words it was taken — the bot's own door wrote it (its audit row says `via: 'page'`); measured inside the
 *     360 px phone, in Russian;
 *  2. the owner (the super_admin ROLE, the supervision view) reads the same question with NO button: the account is a
 *     person's own, and only its holder speaks from it (answer 15);
 *  3. 🙋 «the chat is mine» on another question: the press says for how long the AI stays silent, its buttons are gone,
 *     and the question has left the page the next time it is opened;
 *  4. cleanup, a FINAL TEST (#183): agent_config is a singleton CONFIGURATION row every later spec and the app's
 *     sweep read — put back exactly; the fixtures' cases, chat lines and the cards the run behind the answer wrote are
 *     deleted. The same restore runs in afterAll as a net, because a serial run skips the final test once an earlier
 *     one fails.
 *
 * The answer is relayed by the server's own worker, which here has no model key: the relay stands down and gives the
 * question back to him (said on his card), so the test asserts the press and its record, never the relay's timing.
 */

const OWNER = '+998900000001';
const SELLER = '+998900000009';
const PASSWORD = 'demo1234';
const runId = String(Date.now()).slice(-6);
const tag = runId.replace(/\d/g, (d) => 'abcdefghij'[Number(d)]!);
const QUESTION = `Suyuq atir olib kelamizmi (sinov ${tag})?`;
const ANSWER = 'Yo‘q, suyuqlik olmaymiz.';
const PEER = `86${runId}`;
/** The chat he takes over (🙋), beside the one whose question he answers. */
const TAKEN_PEER = `87${runId}`;
const TAKEN_QUESTION = `Mijoz bilan o‘zingiz gaplashasizmi (sinov ${tag})?`;

interface Bundle {
  agentAi: { caseAnswerTaken: string; caseTaken: string; quti: { kind: { savol: string } } };
}
// Russian is what the demo people read (their stored locale; ru is also the default).
const ru = JSON.parse(readFileSync('messages/ru.json', 'utf8')) as Bundle;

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
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
}

type ConfigRow = Record<string, unknown>;
let snapshot: ConfigRow | null = null;
let caseId = '';
let takenCaseId = '';
let sellerId = '';
let restored = false;

test.beforeAll(async () => {
  const sql = database();
  try {
    const [config] = await sql<ConfigRow[]>`SELECT * FROM agent_config WHERE id = 1`;
    if (!config) throw new Error('agent_config is missing — is 0138 applied?');
    snapshot = config;
    const [seller] = await sql<{ id: string }[]>`SELECT id FROM users WHERE phone = ${SELLER}`;
    sellerId = seller!.id;
    const [client] = await sql<{ id: string }[]>`SELECT id FROM clients WHERE client_code = 'GS777'`;
    // The seller's account is the agent's and the agent runs: a question is answered only while it does (case-answer
    // `caseAnswerable`). The model key is absent here, so no run can write a reply, let alone send one.
    await sql`
      UPDATE agent_config SET owner_user_id = ${sellerId}, mode = 'shadow', session_exclusive_at = now(),
             session_exclusive_by = ${sellerId}
       WHERE id = 1`;
    const asked = async (peer: string, line: string, question: string) => {
      await sql`
        INSERT INTO tg_messages (manager_user_id, peer_id, tg_message_id, direction, body, sent_at, client_id)
        VALUES (${sellerId}, ${peer}::bigint, ${`9${runId}`}::bigint, 'in', ${line}, now() - interval '5 minutes', ${client!.id})`;
      const [row] = await sql<{ id: string }[]>`
        INSERT INTO agent_cases (manager_user_id, peer_id, client_id, kind, topic, status, question, anchor_tg_message_id,
                                 dedupe_key, carded_at)
        VALUES (${sellerId}, ${peer}::bigint, ${client!.id}, 'question', 'supervisor', 'open', ${question},
                ${`9${runId}`}::bigint, ${`q:e2e-${peer}`}, now())
        RETURNING id`;
      return row!.id;
    };
    caseId = await asked(PEER, 'Salom, suyuq atir ham olib kelasizlarmi?', QUESTION);
    takenCaseId = await asked(TAKEN_PEER, 'Rahbar bilan gaplashsam bo‘ladimi?', TAKEN_QUESTION);
  } finally {
    await sql.end();
  }
});

test('the account’s holder answers the AI’s question on «Savollar» — the bot’s own door, said in words', async ({ page }) => {
  await login(page, SELLER);
  await page.goto('/suhbatlar/ai?bolim=savollar');
  // Stage 3a P6: «Savollar» became the first kind of «AI qutisi»; the old address still opens it.
  await expect(page.getByTestId('agent-inbox-savol')).toContainText(ru.agentAi.quti.kind.savol);
  const card = page.locator(`[data-testid="agent-case"][data-case-id="${caseId}"]`);
  await expect(card.getByTestId('agent-case-text')).toContainText(QUESTION);
  await expect(card.getByTestId('agent-case-text')).toContainText('GS777');
  await fitsThePhone(page);

  await card.getByTestId('agent-case-answer').fill(ANSWER);
  await card.getByTestId('agent-case-send').click();
  await expect(card.getByTestId('agent-case-done')).toHaveText(ru.agentAi.caseAnswerTaken);
  await expect(card.getByTestId('agent-error')).toHaveCount(0);

  // The bot's own door took it, from the page: its record says so (whatever the relay did after).
  const sql = database();
  try {
    await expect
      .poll(async () => {
        const [r] = await sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM audit_log
           WHERE entity_type = 'agent_case' AND entity_id = ${caseId}::uuid
             AND after->>'status' = 'answered' AND after->>'via' = 'page' AND actor_id = ${sellerId}::uuid`;
        return r!.n;
      })
      .toBe(1);
  } finally {
    await sql.end();
  }
  await fitsThePhone(page);
});

test('the owner reads the same question with no button — the account is a person’s own', async ({ page }) => {
  await login(page, OWNER);
  await page.goto('/suhbatlar/ai?bolim=savollar');
  const card = page.locator(`[data-testid="agent-case"][data-case-id="${caseId}"]`);
  await expect(card.getByTestId('agent-case-text')).toContainText(QUESTION);
  await expect(card.getByTestId('agent-case-actions')).toHaveCount(0);
  await fitsThePhone(page);
});

test('🙋 on a question: the press says how long the AI stays silent, and the question leaves the page', async ({ page }) => {
  await login(page, SELLER);
  await page.goto('/suhbatlar/ai?bolim=savollar');
  const card = page.locator(`[data-testid="agent-case"][data-case-id="${takenCaseId}"]`);
  await expect(card.getByTestId('agent-case-text')).toContainText(TAKEN_QUESTION);
  await card.getByTestId('agent-case-take').click();
  await expect(card.getByTestId('agent-case-done')).toHaveText(ru.agentAi.caseTaken.replace('{hours}', '24'));
  await expect(card.getByTestId('agent-case-take')).toHaveCount(0);
  await fitsThePhone(page);

  const sql = database();
  try {
    const [row] = await sql<{ status: string }[]>`SELECT status FROM agent_cases WHERE id = ${takenCaseId}`;
    expect(row!.status).toBe('closed');
  } finally {
    await sql.end();
  }

  // Opened again: the page still stands (the list, or its empty word), and this question is not on it.
  await page.reload();
  await expect(page.getByTestId('agent-inbox')).toBeVisible();
  await expect(card).toHaveCount(0);
  await fitsThePhone(page);
});

async function restore() {
  if (restored || !snapshot) return;
  const sql = database();
  try {
    const s = snapshot;
    await sql`
      UPDATE agent_config SET
        mode = ${s.mode as string},
        owner_user_id = ${(s.owner_user_id as string | null) ?? null},
        session_exclusive_at = ${(s.session_exclusive_at as Date | null) ?? null},
        session_exclusive_by = ${(s.session_exclusive_by as string | null) ?? null}
      WHERE id = 1`;
    // The questions, their chat lines and every card the run behind the answer wrote about these chats.
    const peers = [PEER, TAKEN_PEER];
    const cases = [caseId, takenCaseId].filter(Boolean);
    await sql`DELETE FROM agent_cases WHERE peer_id IN ${sql(peers)}`;
    await sql`DELETE FROM agent_runs WHERE peer_id IN ${sql(peers)}`;
    await sql`DELETE FROM agent_conversation_record WHERE peer_id IN ${sql(peers)}`;
    await sql`DELETE FROM agent_conversations WHERE peer_id IN ${sql(peers)}`;
    await sql`DELETE FROM tg_messages WHERE peer_id IN ${sql(peers)}`;
    await sql`
      DELETE FROM notifications WHERE type LIKE 'Agent%'
         AND (payload->>'peerId' IN ${sql(peers)} OR payload->>'caseId' IN ${sql(cases.length ? cases : ['-'])})`;
    restored = true;
  } finally {
    await sql.end();
  }
}

test.afterAll(async () => {
  await restore();
});

test('cleanup: agent_config is back as it was, and the fixture rows are gone', async () => {
  expect(snapshot).not.toBeNull();
  await restore();
  const sql = database();
  try {
    const s = snapshot!;
    const [config] = await sql<ConfigRow[]>`SELECT * FROM agent_config WHERE id = 1`;
    for (const key of ['mode', 'owner_user_id', 'session_exclusive_at', 'session_exclusive_by']) {
      expect(String(config![key]), key).toBe(String(s[key]));
    }
    const peers = [PEER, TAKEN_PEER];
    const [left] = await sql<{ n: number }[]>`
      SELECT (SELECT count(*) FROM agent_cases WHERE peer_id IN ${sql(peers)})::int
           + (SELECT count(*) FROM agent_conversations WHERE peer_id IN ${sql(peers)})::int
           + (SELECT count(*) FROM tg_messages WHERE peer_id IN ${sql(peers)})::int
           + (SELECT count(*) FROM notifications WHERE type LIKE 'Agent%' AND payload->>'peerId' IN ${sql(peers)})::int AS n`;
    expect(left!.n).toBe(0);
  } finally {
    await sql.end();
  }
});
