import postgres from 'postgres';
import { expect, test, type Page } from '@playwright/test';

/**
 * The papers a truck needs (0176, docs/TOVAR-HUJJATLARI.md) on a phone: the list on «Bojxona», the invoice row whose
 * code is changed, «hujjatlar yuborildi» over an open list, and the question at «Jo'natish». The codes are the seeded
 * base's own: a power bank and pine boards.
 */
const marker = `KH${String(Date.now()).slice(-6)}`;
let truckId = '';
/** The Yiwu warehouse's own. */
const LOADER = '+998900000005';
const database = () => postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

test.describe.configure({ mode: 'serial' });

async function login(page: Page, phone = '+998900000001') {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(phone);
  await page.locator('input[name="password"]').fill('demo1234');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test.beforeAll(async () => {
  const sql = database();
  try {
    await sql.begin(async (tx) => {
      const one = async (rows: Promise<{ id: string }[]>) => (await rows)[0]!.id;
      const owner = await one(tx<{ id: string }[]>`SELECT id FROM users WHERE phone = '+998900000001'`);
      const yw = await one(tx<{ id: string }[]>`SELECT id FROM warehouses WHERE code = 'YW'`);
      const uz = await one(tx<{ id: string }[]>`SELECT id FROM warehouses WHERE country = 'UZ' AND active ORDER BY code LIMIT 1`);
      const client = await one(tx<{ id: string }[]>`INSERT INTO clients (id, client_code, name) VALUES (gen_random_uuid(), ${marker}, ${marker}) RETURNING id`);
      const receipt = await one(tx<{ id: string }[]>`
        INSERT INTO receipts (id, number, warehouse_id, client_id, status, confirmed_at, confirmed_by, created_by)
        VALUES (gen_random_uuid(), ${`${marker}-R`}, ${yw}, ${client}, 'confirmed', now(), ${owner}, ${owner}) RETURNING id`);
      truckId = await one(tx<{ id: string }[]>`
        INSERT INTO batches (id, code, origin_warehouse_id, dest_warehouse_id, status, created_by)
        VALUES (gen_random_uuid(), ${`${marker}-T`}, ${yw}, ${uz}, 'loading', ${owner}) RETURNING id`);
      for (const [seq, letter, zh, ru, code] of [
        [1, 'A', `充电宝${marker}`, 'Повербанк', '8507600000'],
        [2, 'B', `木板${marker}`, 'Доска сосновая', '4407110000'],
        [3, 'C', `杂货${marker}`, 'Разное', null],
      ] as const) {
        const lot = await one(tx<{ id: string }[]>`
          INSERT INTO receipt_lots (id, receipt_id, seq, letter, cycle_no, product_name_zh, product_name_ru, box_count, dims_mode, total_weight_kg, total_volume_m3)
          VALUES (gen_random_uuid(), ${receipt}, ${seq}, ${letter}, 1, ${zh}, ${ru}, 1, 'mixed', 10, 0.1) RETURNING id`);
        await tx`INSERT INTO boxes (id, lot_id, short_code, seq_in_lot, status, current_batch_id, current_warehouse_id)
                 VALUES (gen_random_uuid(), ${lot}, ${`${marker}-${letter}`}, 1, 'loading', ${truckId}, ${yw})`;
        if (code) {
          await tx`INSERT INTO tnved_assignments (id, product_key, product_name_zh, tnved_code) VALUES (gen_random_uuid(), ${zh.toLowerCase()}, ${zh}, ${code})`;
        }
      }
    });
  } finally {
    await sql.end();
  }
});

test('«Bojxona» lists the papers of both borders, and each is answered', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${truckId}/tnved`);
  const panel = page.getByTestId('truck-docs');
  await expect(panel.getByTestId('truck-docs-cn_export').locator('[data-kind="X_BATT"]')).toHaveAttribute('data-level', 'need');
  await expect(panel.getByTestId('truck-docs-uz_import').locator('[data-kind="IKR"]')).toHaveAttribute('data-open', 'true');
  await expect(panel.getByTestId('truck-docs-codeless')).toContainText('Разное');
  await fits(page);

  // The invoice does not go out over an open list without a reason.
  await page.getByTestId('tnved-sent-toggle').click();
  await expect(page.getByTestId('sent-open-docs')).toBeVisible();
  await expect(page.getByTestId('sent-docs-anyway')).toBeDisabled();
  await fits(page);

  const ikr = panel.locator('[data-kind="IKR"]');
  await ikr.getByTestId('truck-doc-ready').click();
  await expect(ikr).toHaveAttribute('data-open', 'false', { timeout: 15_000 });
  // The paper in hand: its file answers its kind, and takes the answer away with it.
  const cert = panel.locator('[data-kind="CERT"]');
  await expect(cert).toHaveAttribute('data-open', 'true');
  await cert.locator('input[type="file"]').setInputFiles({ name: 'sertifikat.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
  await expect(cert).toHaveAttribute('data-open', 'false', { timeout: 15_000 });
  await fits(page);
  await cert.getByRole('button', { name: '✕' }).click();
  await expect(cert).toHaveAttribute('data-open', 'true', { timeout: 15_000 });
  const battery = panel.locator('[data-kind="X_BATT"]');
  await battery.getByTestId('truck-doc-skip').click();
  await expect(battery.getByTestId('truck-doc-note-save')).toBeDisabled();
  await battery.getByTestId('truck-doc-note').fill('batareyasiz model');
  await battery.getByTestId('truck-doc-note-save').click();
  await expect(battery.getByTestId('truck-doc-check')).toContainText('batareyasiz model', { timeout: 15_000 });
  await fits(page);
});

test('a code typed on the invoice shows its prohibition at once', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${truckId}/tnved/invoys`);
  const row = page.getByTestId('invoice-row').filter({ has: page.locator('input[value="4407110000"]') });
  // A closed row says that a paper is asked; which one is a tap away.
  await expect(row.getByTestId('invoice-row-short')).toContainText('📄');
  await row.getByTestId('invoice-open').click();
  await expect(row.locator('[data-testid="doc-need"][data-kind="IKR"]')).toBeVisible();
  const papers = page.getByTestId('invoice-docs-open');
  await papers.click();
  await expect(page.getByTestId('invoice-docs').locator('[data-kind="IKR"]')).toBeVisible();
  await papers.click();
  const typed = page.getByTestId('invoice-row').nth(2);
  await typed.getByTestId('invoice-open').click();
  await typed.getByTestId('invoice-code').fill('2404120000');
  // The prohibition stands on the row and on the summary with nothing opened for it.
  await expect(papers).toContainText('⛔', { timeout: 15_000 });
  await expect(typed.getByTestId('invoice-row-short')).toContainText('⛔');
  await papers.click();
  await expect(page.getByTestId('invoice-docs').locator('[data-kind="BAN"]')).toBeVisible();
  await fits(page);
  const chip = page.locator('[data-testid="doc-need"][data-kind="BAN"]').first();
  await chip.click();
  await expect(page.getByTestId('doc-need-open').first()).toBeVisible();
  await fits(page);
});

test('prohibited goods: the loader cannot send the truck, and is told whom to ask', async ({ page }) => {
  const sql = database();
  const zh = `杂货${marker}`;
  try {
    await sql`INSERT INTO tnved_assignments (id, product_key, product_name_zh, tnved_code) VALUES (gen_random_uuid(), ${zh.toLowerCase()}, ${zh}, '2404120000')`;
    await login(page, LOADER);
    await page.goto(`/batches/${truckId}`);
    await page.getByTestId('depart-batch').click();
    await expect(page.getByTestId('depart-docs-blocked')).toBeVisible();
    await expect(page.getByTestId('depart-questions-next')).toBeDisabled();
    await fits(page);
  } finally {
    await sql`DELETE FROM tnved_assignments WHERE product_name_zh = ${zh}`;
    await sql.end();
  }
});

test('«Hujjatlar yuborildi» takes a reason, and «Jo‘natish» asks once more', async ({ page }) => {
  await login(page);
  await page.goto(`/batches/${truckId}/tnved`);
  await page.getByTestId('tnved-sent-toggle').click();
  await page.getByTestId('sent-docs-reason').fill('sertifikat keyin keladi');
  await page.getByTestId('sent-docs-anyway').click();
  await expect(page.getByTestId('tnved-sent-toggle')).toContainText('✅', { timeout: 15_000 });

  await page.goto(`/batches/${truckId}`);
  await page.getByTestId('depart-batch').click();
  const ask = page.getByTestId('depart-questions');
  await expect(ask).toHaveAttribute('data-step', 'docs');
  await expect(ask.getByTestId('depart-doc').first()).toBeVisible();
  await expect(ask.locator('[data-kind="IKR"]')).toHaveCount(0);
  await ask.getByTestId('depart-docs-no').click();
  await expect(page.getByTestId('depart-questions-next')).toBeDisabled();
  await page.getByTestId('depart-docs-note').fill('mijoz o‘zi olib keladi');
  await fits(page);
  await page.getByTestId('depart-questions-next').click();
  await expect(ask).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId('depart-batch')).toHaveCount(0);

  await page.goto(`/batches/${truckId}/lenta`);
  await expect(page.getByText('mijoz o‘zi olib keladi')).toBeVisible();
  await expect(page.getByText('sertifikat keyin keladi')).toBeVisible();
  await expect(page.getByText('batareyasiz model')).toBeVisible();
  await fits(page);
});

test('the dictionary answers a code', async ({ page }) => {
  await login(page, '+998900000004');
  await page.goto('/hisoblash/lugatlar?kod=4407110000');
  await expect(page.locator('[data-testid="doc-rule-row"][data-kind="IKR"]').first()).toBeVisible();
  await fits(page);
});

test('cleanup', async () => {
  const sql = database();
  try {
    await sql.begin(async (tx) => {
      await tx`DELETE FROM attachments WHERE entity_id = ${truckId}`;
      await tx`DELETE FROM batch_doc_checks WHERE batch_id = ${truckId}`;
      await tx`DELETE FROM batch_sent_compositions WHERE batch_id = ${truckId}`;
      const lots = (await tx<{ id: string }[]>`SELECT l.id FROM receipt_lots l JOIN receipts r ON r.id = l.receipt_id WHERE r.number = ${`${marker}-R`}`).map((l) => l.id);
      const boxes = (await tx<{ id: string }[]>`SELECT id FROM boxes WHERE lot_id IN ${tx(lots)}`).map((b) => b.id);
      await tx`DELETE FROM box_movements WHERE box_id IN ${tx(boxes)}`;
      await tx`DELETE FROM boxes WHERE lot_id IN ${tx(lots)}`;
      await tx`DELETE FROM receipt_lots WHERE id IN ${tx(lots)}`;
      await tx`DELETE FROM batches WHERE id = ${truckId}`;
      await tx`DELETE FROM receipts WHERE number = ${`${marker}-R`}`;
      await tx`DELETE FROM clients WHERE client_code = ${marker}`;
      await tx`DELETE FROM tnved_assignments WHERE product_name_zh LIKE ${`%${marker}`}`;
    });
    const [left] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM batches WHERE code = ${`${marker}-T`}`;
    expect(left!.n).toBe(0);
  } finally {
    await sql.end();
  }
});
