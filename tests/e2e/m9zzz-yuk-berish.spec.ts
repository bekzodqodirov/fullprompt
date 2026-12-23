import { expect, test, type Page } from '@playwright/test';
import { cleanupAll, colleagueTakes, currentRun, database, handedOf, mint, newRun, PASSWORD, type Run } from './yuk-berish-fixture';

/**
 * «Yuk berish» by count, by truck, with no ban (docs/YUK-BERISH.md; the
 * owner, 2026-12-22: «strickt rule'larni olib tashla … partiya mashina
 * nomerlari ko'rinadigan … odatda sanab tarqatyabti»), as a warehouse KEEPER
 * on the phone project (360 px).
 *
 * The rules are proven in tests/integration/issue-counter and issue-truck-in.
 * What only a browser shows: the person is found by the plate on the lorry,
 * both codes go in one press though he owes money and nothing has a price, a
 * wrong number takes the keeper to it, a lost answer is not a second
 * handover and not a second count, a colleague's press is named, a mistake comes back, and a truck
 * nobody accepted is counted in and handed out at once.
 *
 * NOT serial, on purpose: a failure must not skip the cleanup. Every test
 * reads its run back from the database (#523).
 */

async function login(page: Page, run: Run) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(run.keeperPhone);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}

/** The document is exactly the phone: no overflow, and no zoom-out (#400, e2e-width-oracle). */
async function fitsThePhone(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(client).toBe(360);
  expect(scroll).toBeLessThanOrEqual(client);
}

const lineOf = (page: Page, code: string, letter = 'A') => page.getByTestId('issue-line').filter({ hasText: `${code}-${letter}` });
const boxOf = (page: Page, code: string, letter = 'A') => lineOf(page, code, letter).locator('input');

async function run(): Promise<Run> {
  const sql = database();
  try {
    return await currentRun(sql);
  } finally {
    await sql.end();
  }
}
async function handed(code: string) {
  const sql = database();
  try {
    return await handedOf(sql, code);
  } finally {
    await sql.end();
  }
}

async function openPerson(page: Page, r: Run) {
  await page.goto('/issue');
  await page.getByTestId('issue-search').fill(r.first);
  await page.getByTestId('issue-party').filter({ hasText: r.first }).click();
  await expect(lineOf(page, r.first).first()).toBeVisible({ timeout: 10_000 });
}

test('found by the lorry’s plate; two codes in one press, on debt and with no price', async ({ page }) => {
  const r = newRun();
  const sql = database();
  try {
    await cleanupAll(sql);
    await mint(sql, r);
  } finally {
    await sql.end();
  }
  await login(page, r);
  await page.goto('/issue');
  // The truck nobody accepted is the main screen's (his 2026-12-22 message):
  // the counter lists none, and still answers when its plate is typed.
  await expect(page.getByTestId('issue-truck-chip').filter({ hasText: r.truckA.code })).toBeVisible();
  await expect(page.getByTestId('issue-incoming')).toHaveCount(0);
  await page.getByTestId('issue-search').fill(r.truckB.plate);
  await expect(page.getByTestId(`issue-incoming-${r.truckB.code}`)).toContainText(r.truckB.plate);
  await page.getByTestId('issue-search').fill('');
  await expect(page.getByTestId('issue-truck-chip').filter({ hasText: r.truckA.code })).toContainText(r.truckA.plate);
  // Typed the way it is read off the lorry: small letters, a space.
  await page.getByTestId('issue-search').fill(`${r.truckA.plate.slice(0, 3)} ${r.truckA.plate.slice(3)}`.toLowerCase());
  const person = page.getByTestId('issue-party').filter({ hasText: r.personName });
  await expect(person).toHaveCount(1);
  await expect(person).toContainText(r.first);
  await expect(person).toContainText(r.second);
  await fitsThePhone(page);
  await person.click();

  await expect(page.getByTestId('issue-debt')).toContainText('77.77');
  await expect(page.getByTestId('issue-truck')).toContainText(r.truckA.plate);
  // The name is already there; nothing is typed, so nothing goes.
  await expect(page.getByTestId('issue-receiver')).toContainText(r.personName);
  const give = page.getByTestId('issue-give');
  await expect(give).toBeDisabled();

  // More than stands here: said beside the box, and the bar's button leads to it.
  await boxOf(page, r.first).fill('99');
  await expect(page.getByTestId('issue-line-problem')).toContainText('30');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await boxOf(page, r.second).focus();
  await give.click();
  await expect(boxOf(page, r.first)).toBeFocused();

  await boxOf(page, r.first).fill('10');
  await lineOf(page, r.second).locator('button').last().click();
  await expect(boxOf(page, r.second)).toHaveValue('12');
  await expect(give).toContainText('22');
  await fitsThePhone(page);
  // The lot's words and its number are two things: neither lies on the other.
  const apart = await lineOf(page, r.first).evaluate((el) => {
    const words = [...el.querySelectorAll('span')].map((span) => span.getBoundingClientRect());
    const box = el.querySelector('input')!.getBoundingClientRect();
    return words.every((w) => w.right <= box.left + 0.5 || w.bottom <= box.top + 0.5 || w.top >= box.bottom - 0.5);
  });
  expect(apart).toBe(true);

  await give.click();
  const done = page.getByTestId('issue-done');
  await expect(done).toContainText('22', { timeout: 15_000 });
  await expect(page.getByTestId('issue-act')).toHaveCount(2);
  expect(await handed(r.first)).toEqual({ out: 10, handovers: 1 });
  expect(await handed(r.second)).toEqual({ out: 12, handovers: 1 });
  const act = await page.request.get((await page.getByTestId('issue-act').first().getAttribute('href'))!);
  expect(act.status()).toBe(200);
  expect((await act.body()).subarray(0, 4).toString()).toBe('%PDF');
  await fitsThePhone(page);
});

test('a lost answer: the same press again hands nothing out twice, and says so', async ({ page }) => {
  const r = await run();
  await login(page, r);
  await openPerson(page, r);
  const before = await handed(r.first);
  await expect(page.getByTestId('issue-today').first()).toContainText(r.keeperName);
  await boxOf(page, r.first).fill('3');
  // The server does the work and the phone never hears about it.
  await page.route('**/issue', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await page.getByTestId('issue-give').click();
  await expect(page.getByTestId('issue-error')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => handed(r.first)).toEqual({ out: before.out + 3, handovers: before.handovers + 1 });
  await page.unroute('**/issue');

  // «And two of the other code»: the same button now says five — and is told
  // about its FIRST sending. The two did not go, and stay in their box.
  const other = await handed(r.second);
  await boxOf(page, r.second, 'B').fill('2');
  await page.getByTestId('issue-give').click();
  await expect(page.getByTestId('issue-done')).toContainText('3', { timeout: 15_000 });
  expect(await handed(r.first)).toEqual({ out: before.out + 3, handovers: before.handovers + 1 });
  expect(await handed(r.second)).toEqual(other);
  await expect(boxOf(page, r.first)).toHaveValue('');
  await expect(boxOf(page, r.second, 'B')).toHaveValue('2');
  await boxOf(page, r.second, 'B').fill('');

  // Lost again, and this time he goes BACK: the list itself says it was written.
  await boxOf(page, r.first).fill('2');
  await page.route('**/issue', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await page.getByTestId('issue-give').click();
  await expect(page.getByTestId('issue-error')).toBeVisible({ timeout: 15_000 });
  await page.unroute('**/issue');
  await page.getByTestId('issue-back').click();
  await expect(page.getByTestId('issue-done')).toContainText('2', { timeout: 15_000 });
  await expect(page.getByTestId('issue-act')).toHaveCount(1);
  await fitsThePhone(page);
  await page.getByTestId('issue-next').click();
  await expect(page.getByTestId('issue-done')).toHaveCount(0);
  expect(await handed(r.first)).toEqual({ out: before.out + 5, handovers: before.handovers + 2 });

  // …and one that never reached the server: the cartons may be in the car, so
  // the list says «not written» and leads back to the person.
  await openPerson(page, r);
  await boxOf(page, r.first).fill('1');
  await page.route('**/issue', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()));
  await page.getByTestId('issue-give').click();
  await expect(page.getByTestId('issue-error')).toBeVisible({ timeout: 15_000 });
  await page.unroute('**/issue');
  await page.getByTestId('issue-back').click();
  const lost = page.getByTestId('issue-press-lost');
  await expect(lost).toContainText(r.first, { timeout: 15_000 });
  await fitsThePhone(page);
  await page.getByTestId('issue-press-lost-open').click();
  await expect(lineOf(page, r.first).first()).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('issue-back').click();
  await expect(page.getByTestId('issue-party').first()).toBeVisible({ timeout: 10_000 });
  await expect(lost).toHaveCount(0);
  expect((await handed(r.first)).out).toBe(before.out + 5);
});

test('a colleague took some meanwhile: refused with the lot, who, and what is left', async ({ page }) => {
  const r = await run();
  await login(page, r);
  await openPerson(page, r);
  await boxOf(page, r.first).fill('5');
  const before = await handed(r.first);
  const sql = database();
  try {
    await colleagueTakes(sql, r.first, 4);
  } finally {
    await sql.end();
  }
  await page.getByTestId('issue-give').click();
  const error = page.getByTestId('issue-error');
  await expect(error).toBeVisible({ timeout: 15_000 });
  await expect(error).toContainText(`${r.first}-A`);
  await expect(error).toContainText('Admin Demo');
  await expect(error).toContainText(String(30 - before.out - 4));
  // The number he counted stays in the box, over a fresh and smaller shelf:
  // are these five among the four that left? He says so, or nothing goes.
  await expect(boxOf(page, r.first)).toHaveValue('5');
  await expect(page.getByTestId('issue-line-problem')).toContainText(String(30 - before.out));
  await page.getByTestId('issue-give').click();
  expect((await handed(r.first)).out).toBe(before.out + 4);
  await fitsThePhone(page);
  await page.getByTestId('issue-line-keep').click();
  await expect(page.getByTestId('issue-line-problem')).toHaveCount(0);
  await page.getByTestId('issue-give').click();
  await expect(page.getByTestId('issue-done')).toContainText('5', { timeout: 15_000 });
  expect((await handed(r.first)).out).toBe(before.out + 9);
});

test('typed by mistake: the keeper takes it back the same day, with a reason', async ({ page }) => {
  const r = await run();
  await login(page, r);
  const before = await handed(r.second);
  await page.goto('/issue');
  await page.getByTestId('issue-handed').click();
  const row = page.getByTestId('handed-row').filter({ hasText: r.second });
  await expect(row).toHaveCount(1);
  await fitsThePhone(page);
  await row.getByTestId('return-open').click();
  await row.locator('[data-testid^="return-count-"]').fill('2');
  const send = row.getByTestId('return-send');
  await expect(send).toBeDisabled();
  await row.getByTestId('return-reason').fill('Adashib yozilgan');
  await send.click();
  await expect(row.getByTestId('handed-returned')).toContainText('Adashib yozilgan', { timeout: 15_000 });
  expect((await handed(r.second)).out).toBe(before.out - 2);
  await fitsThePhone(page);
  // …and the two stand at the counter again.
  await page.goto('/issue');
  await page.getByTestId('issue-search').fill(r.second);
  await expect(page.getByTestId('issue-party').filter({ hasText: r.second })).toHaveCount(1);
});

test('a truck nobody accepted: the keeper counts it in and hands it out at once', async ({ page }) => {
  const r = await run();
  await login(page, r);
  const before = await handed(r.first);
  // From his main screen, where the lorry waits under «Qabul qilish».
  await page.goto('/');
  const lorry = page.getByTestId(`home-incoming-${r.truckB.code}`);
  await expect(lorry).toContainText(r.truckB.plate);
  await fitsThePhone(page);
  await lorry.click();
  await expect(page.getByTestId('truck-count-name')).toContainText(r.truckB.plate);
  const line = page.getByTestId('truck-count-line');
  await expect(line).toHaveCount(1);
  // Empty until counted; more than the truck carried is not his to write.
  await expect(line.locator('input')).toHaveValue('');
  await expect(page.getByTestId('truck-count-accept')).toBeDisabled();
  await line.locator('input').fill('9');
  await expect(page.getByTestId('truck-count-problem')).toContainText('8');
  await line.locator('input').fill('7');
  await page.getByTestId('truck-count-accept').click();
  // ONE confirm: how many, and the lot that is short by one.
  await expect(page.getByTestId('truck-count-confirm')).toContainText('7 / 8');
  await fitsThePhone(page);
  // The yard's wifi: the server wrote the seven, the phone never heard. The page
  // is opened again over «7 qabul qilingan» — and seven more were added to it
  // when the number was read against the page instead of what it was typed over (#1903).
  await page.route('**/issue/mashina/**', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await page.getByTestId('truck-count-yes').click();
  await expect(page.getByTestId('truck-count-unanswered')).toBeVisible({ timeout: 20_000 });
  await page.unroute('**/issue/mashina/**');
  await page.reload();
  await expect(page.getByTestId('truck-count-unanswered')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('truck-count-aboard')).toContainText('1');
  await fitsThePhone(page);
  await page.getByTestId('truck-count-accept').click();
  await expect(page.getByTestId('truck-count-result')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('truck-count-unanswered')).toHaveCount(0);
  await expect(page.getByTestId('truck-count-aboard')).toContainText('1');
  await fitsThePhone(page);

  // The last one turns up behind the seat. Now nothing is aboard and the truck
  // closes — and the «✅» has to outlive the page that closes with it (#1901).
  await line.locator('input').fill('1');
  await page.getByTestId('truck-count-accept').click();
  await page.getByTestId('truck-count-yes').click();
  await expect(page.getByTestId('truck-count-result')).toContainText('✅', { timeout: 20_000 });
  await expect(page.getByTestId('truck-count-line')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId('truck-count-result')).toContainText('✅');
  await page.getByTestId('truck-count-to-issue').click();

  await page.getByTestId('issue-search').fill(r.first);
  await page.getByTestId('issue-party').filter({ hasText: r.first }).click();
  const fromB = page.getByTestId('issue-truck').filter({ hasText: r.truckB.code });
  await expect(fromB).toBeVisible({ timeout: 10_000 });
  await fromB.locator('input').fill('8');
  await page.getByTestId('issue-give').click();
  await expect(page.getByTestId('issue-done')).toContainText('8', { timeout: 15_000 });
  expect((await handed(r.first)).out).toBe(before.out + 8);
});

test('cleanup: no cargo, no truck, no debt and no keeper is left behind', async () => {
  const sql = database();
  try {
    expect(await cleanupAll(sql)).toEqual({ standing: 0, trucks: 0, keepers: 0 });
  } finally {
    await sql.end();
  }
});
