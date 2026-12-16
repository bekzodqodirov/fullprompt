import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

/**
 * «Yo'lkira tarifi — ro'yxat bilan» on the phone (docs/TARIF-ROYXAT.md D7, his 2.2 a / 2.3 a / 2.4 a / 2.5 b):
 *
 *  1. /admin/tarif shows each known column ONCE — «Hozir amalda · 01.01.2026 dan» — and Horgos as reading Kashgar's
 *     column from 09.12.2026 (§9, his «1 a»), with no editor of its own; Kashgar's card names it. These steps pin the
 *     WORDS only — that Horgos is really priced from Kashgar is proven against postgres (tariff-follow, calc-seal's
 *     density walk, calc-actuals' Horgos seal), never here (review T1);
 *  2. «✏️ Yangi narxlar» opens on the list in force: every band with ITS unit (the 1000+ band «/ kg»), the
 *     number boxes wide enough for «1000» at 360 px (judge OWN-1), the save's own live check;
 *  3. the 1000+ row removed and added again comes back «/ kg» (judge OWN-2);
 *  4. a whole list saved FAR ahead for Kashgar — never today's column, which every later spec prices from (#183,
 *     judge OWN-10) — appears as «📅 … dan» beside the column in force, unchanged;
 *  5. its «✏️ O‘zgartirish» opens on that list at that date, the date not offered (review SCREEN-1), and an unchanged
 *     list is said live, never saved (SCREEN-8);
 *  6. 🗑 takes it back;
 *  7. the VED's read-only copy says the same about Horgos; and a final TEST proves the database holds nothing of it.
 *
 * Serial: every step reads the one before.
 */

const OWNER = '+998900000001';
const VED = '+998900000004';
/** The demo users read the page in ru (seed-demo's default) — the zones' labels come from that bundle (review T3). */
const ZONES = (JSON.parse(readFileSync('messages/ru.json', 'utf8')) as { calc: { zones: Record<string, string> } }).calc.zones;
const DEMO_PASSWORD = 'demo1234';

test.describe.configure({ mode: 'serial' });

/** Tashkent's calendar day, `days` from now — the page judges «today» on that clock. */
function tashkent(days = 0): string {
  const at = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(at);
}
const TODAY = tashkent();
const FAR = tashkent(600);
const dmy = (d: string) => d.split('-').reverse().join('.');

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required to clean this spec');
  return postgres(url, { max: 1, onnotice: () => {} });
}

async function sweep() {
  const sql = database();
  try {
    await sql`DELETE FROM calc_freight_tariffs WHERE zone = 'kashgar' AND effective_date = ${FAR}::date`;
    await sql`DELETE FROM calc_tariff_lists WHERE zone = 'kashgar' AND effective_date = ${FAR}::date`;
  } finally {
    await sql.end();
  }
}

async function login(page: Page, phone: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(phone);
  await page.locator('input[name="password"]').fill(DEMO_PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

async function fitsThePhone(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(client).toBe(360);
  expect(scroll).toBeLessThanOrEqual(client);
}

let page: Page;

test.beforeAll(async ({ browser }) => {
  // A run killed half-way (or Playwright's retry) left its list: taken back before anything is read.
  await sweep();
  page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  await login(page, OWNER);
});

test.afterAll(async () => {
  await page?.close();
});

test('each known column once, in force from its date; Horgos reads Kashgar’s column, with no editor', async () => {
  await page.goto('/admin/tarif');
  for (const zone of ['cn', 'kashgar']) {
    const current = page.getByTestId(`tariff-current-${zone}`);
    await expect(current).toContainText(`${dmy('2026-01-01')}`);
    await expect(current.getByTestId('tariff-band')).toHaveCount(12);
  }
  const follows = page.getByTestId('tariff-follows-horgos');
  await expect(follows).toBeVisible();
  await expect(follows).toContainText(dmy('2026-12-09'));
  await expect(follows).toContainText(ZONES.kashgar!);
  await expect(page.getByTestId('tariff-new-horgos-open')).toHaveCount(0);
  await expect(page.getByTestId('tariff-follows-unread-horgos')).toHaveCount(0);
  await expect(page.getByTestId('tariff-followed-by-kashgar')).toContainText(ZONES.horgos!);
  await expect(page.getByTestId('tariff-future-kashgar')).toHaveCount(0);
  await fitsThePhone(page);
});

test('«Yangi narxlar» opens on the list in force, units carried, boxes that hold «1000» at 360 px', async () => {
  const card = page.getByTestId('tariff-zone-kashgar');
  await card.getByTestId('tariff-new-kashgar-open').click();
  const editor = card.getByTestId('tariff-new-kashgar');
  const rows = editor.getByTestId('tariff-edit-row');
  await expect(rows).toHaveCount(12);
  await expect(rows.last().getByTestId('tariff-edit-unit')).toHaveValue('kg');
  await expect(rows.first().getByTestId('tariff-edit-unit')).toHaveValue('m3');
  await expect(editor.getByTestId('tariff-edit-date')).toHaveValue(TODAY);
  await expect(editor.getByTestId('tariff-edit-when')).toContainText(dmy(TODAY));
  // Said where the save is pressed: Horgos is priced from this list too (§9).
  await expect(editor.getByTestId('tariff-edit-followers')).toContainText(ZONES.horgos!);
  // The number boxes on a phone: «1000», «99999», «1234.5678» are shown whole (judge OWN-1).
  const min = rows.first().getByTestId('tariff-edit-min');
  for (const typed of ['1000', '99999', '1234.5678']) {
    await min.fill(typed);
    const { scroll, client } = await min.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(scroll, typed).toBeLessThanOrEqual(client);
  }
  // …and the save's own check, live: 1000 as the first floor leaves 1-999 in no row.
  await expect(editor.getByTestId('tariff-edit-check')).toBeVisible();
  await expect(editor.getByTestId('tariff-edit-save')).toBeDisabled();
  await min.fill('1');
  await expect(editor.getByTestId('tariff-edit-check')).toHaveCount(0);
  // An overlap typed live: both rows it falls in are marked, the way the stored table marks one (judge OWN-3).
  const second = rows.nth(1).getByTestId('tariff-edit-min');
  const was = await second.inputValue();
  await second.fill('90');
  await expect(editor.getByTestId('tariff-edit-check')).toBeVisible();
  await expect(editor.locator('[data-testid="tariff-edit-row"][data-overlap="true"]')).toHaveCount(2);
  await second.fill(was);
  await expect(editor.locator('[data-testid="tariff-edit-row"][data-overlap="true"]')).toHaveCount(0);
  // On a phone the header row is hidden and the rows open filled: one line says which box is which.
  await expect(editor.getByTestId('tariff-edit-phone-labels')).toBeVisible();
  await fitsThePhone(page);
});

test('the 1000+ row removed and added again comes back «/ kg» — the unit of the list it was built on', async () => {
  const editor = page.getByTestId('tariff-new-kashgar');
  const rows = editor.getByTestId('tariff-edit-row');
  const topPrice = await rows.last().getByTestId('tariff-edit-price').inputValue();
  await rows.last().getByTestId('tariff-edit-remove').click();
  await expect(rows).toHaveCount(11);
  await expect(editor.getByTestId('tariff-edit-check')).toBeVisible();
  await editor.getByTestId('tariff-edit-add').click();
  await expect(rows).toHaveCount(12);
  await expect(rows.last().getByTestId('tariff-edit-min')).toHaveValue('1000');
  await expect(rows.last().getByTestId('tariff-edit-unit')).toHaveValue('kg');
  await rows.last().getByTestId('tariff-edit-price').fill(topPrice);
  await expect(editor.getByTestId('tariff-edit-check')).toHaveCount(0);
  await expect(editor.getByTestId('tariff-edit-units')).toHaveCount(0);
});

test('a whole list saved FAR ahead stands beside the column in force, which does not move', async () => {
  const editor = page.getByTestId('tariff-new-kashgar');
  const first = editor.getByTestId('tariff-edit-row').first();
  const price = Number(await first.getByTestId('tariff-edit-price').inputValue());
  await first.getByTestId('tariff-edit-price').fill(String(price + 5));
  await editor.getByTestId('tariff-edit-date').fill(FAR);
  await expect(editor.getByTestId('tariff-edit-when')).toContainText(dmy(FAR));
  await expect(editor.getByTestId('tariff-edit-later')).toHaveCount(0);
  const save = editor.getByTestId('tariff-edit-save');
  await expect(save).toContainText(dmy(FAR));
  await save.click();
  const future = page.getByTestId('tariff-future-kashgar');
  await expect(future).toHaveCount(1);
  await expect(future).toContainText(dmy(FAR));
  await expect(future.getByTestId('tariff-band').first()).toContainText(`$${price + 5}`);
  // The column in force today is untouched (2.5 b — a list never reaches back).
  await expect(page.getByTestId('tariff-current-kashgar').getByTestId('tariff-band').first()).toContainText(`$${price}`);
  await fitsThePhone(page);
});

test('«✏️ O‘zgartirish» edits that list at its own date, and an unchanged list is said, not saved (SCREEN-1/-8)', async () => {
  const card = page.getByTestId(`tariff-edit-kashgar-${FAR}-open`);
  await card.click();
  const editor = page.getByTestId(`tariff-edit-kashgar-${FAR}`);
  const when = editor.getByTestId('tariff-edit-date');
  await expect(when).toHaveValue(FAR);
  await expect(when).toBeDisabled();
  // Opened on that very list: saving it unchanged would only mint an empty version — the editor says so live,
  // quietly (it is the editor's first state, not a mistake), and Save waits for a change.
  await expect(editor.getByTestId('tariff-edit-same')).toBeVisible();
  await expect(editor.getByTestId('tariff-edit-check')).toHaveCount(0);
  await expect(editor.getByTestId('tariff-edit-save')).toBeDisabled();
  await fitsThePhone(page);
  await editor.getByTestId('tariff-edit-cancel').click();
  await expect(editor).toHaveCount(0);
});

test('🗑 takes the future list back — the column from that date is the one in force again', async () => {
  // The confirm says Horgos moves with it (§9 — review T-4: read before it is accepted).
  let said = '';
  page.once('dialog', (d) => {
    said = d.message();
    void d.accept();
  });
  await page.getByTestId(`tariff-delete-kashgar-${FAR}`).click();
  await expect.poll(() => said).toContain(ZONES.horgos!);
  await expect(page.getByTestId('tariff-future-kashgar')).toHaveCount(0);
});

test('the VED’s read-only copy says the same about Horgos (§9)', async () => {
  await login(page, VED);
  await page.goto('/hisoblash/lugatlar');
  const follows = page.getByTestId('dict-tariff-follows-horgos');
  await expect(follows).toBeVisible();
  await expect(follows).toContainText(ZONES.kashgar!);
  await expect(follows).toContainText(dmy('2026-12-09'));
  await fitsThePhone(page);
});

test('cleanup: nothing of this spec is left in the tariff (a final TEST, #183)', async () => {
  const sql = database();
  try {
    const rows = await sql`SELECT count(*)::int AS n FROM calc_freight_tariffs WHERE zone = 'kashgar' AND effective_date = ${FAR}::date`;
    const lists = await sql`SELECT count(*)::int AS n FROM calc_tariff_lists WHERE zone = 'kashgar' AND effective_date = ${FAR}::date`;
    expect(rows[0]!.n).toBe(0);
    expect(lists[0]!.n).toBe(0);
  } finally {
    await sql.end();
  }
  await sweep();
});
