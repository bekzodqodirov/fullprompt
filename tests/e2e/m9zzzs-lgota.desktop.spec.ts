import { expect, test, type Page } from '@playwright/test';

/**
 * A lgota from the dictionary to the calculation (0173): the VED writes the
 * act on «Lug'atlar», the calculation shows it beside the ordinary duty, and
 * only the press lowers the figure.
 *
 * The act is this file's own, on a code no published list covers, and is
 * switched off at the end: a row left on would speak to every later
 * calculation of that code (#183).
 */
const ACT = `E2E qarori ${Date.now()}`;
const CODE = '7013990000';
let leadName = '';
let requestUrl = '';

async function login(page: Page) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('input[name="identifier"]').fill('+998900000001');
  await page.locator('input[name="password"]').fill('demo1234');
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page).toHaveURL('/');
}
const fits = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);

test.describe.configure({ mode: 'serial' });

test('the VED writes a lgota and finds it by the full code', async ({ page }) => {
  await login(page);
  await page.goto('/hisoblash/lugatlar');
  await page.getByTestId('lgota-add').click();
  await page.getByTestId('lgota-code').fill('7013');
  await page.getByTestId('lgota-duty').fill('0');
  await page.getByTestId('lgota-act').fill(ACT);
  await page.getByTestId('lgota-condition').fill('faqat sinov uchun');
  await page.getByTestId('lgota-save').click();
  await expect(page.getByTestId('lgota-form')).toHaveCount(0, { timeout: 15_000 });

  await page.goto(`/hisoblash/lugatlar?kod=${CODE}`);
  await expect(page.getByTestId('lgota-row').filter({ hasText: ACT })).toBeVisible();
  await fits(page);
});

test('the calculation shows it, and the press takes the duty off', async ({ page }) => {
  await login(page);
  await page.goto('/crm');
  await page.getByTestId('quick-create').click();
  const pickLead = page.getByTestId('quick-kind-lead');
  if (await pickLead.count()) await pickLead.click();
  leadName = `Lgota e2e ${Date.now()}`;
  await page.getByTestId('quick-name').fill(leadName);
  await page.getByTestId('quick-save').click();
  const made = page.getByTestId('quick-made');
  await expect(made).toBeVisible({ timeout: 15_000 });
  await page.goto((await made.getByRole('link').first().getAttribute('href'))!);
  await page.getByTestId('calc-panel').click();
  await page.getByTestId('calc-section-rastamojka').click();
  await page.getByTestId('calc-goods').fill('stakan, 100');
  await page.getByTestId('calc-send').click();
  await expect(page.getByTestId('calc-open')).toBeVisible({ timeout: 15_000 });
  requestUrl = (await page.getByTestId('calc-open-link').first().getAttribute('href'))!;

  await page.goto(requestUrl);
  await page.locator('[data-cell="tnvedCode"][data-row="0"]').fill(CODE);
  await page.getByTestId('calc-save-table').click();
  const block = page.getByTestId('calc-group-row').first();
  await expect(block).toContainText(CODE, { timeout: 15_000 });
  const line = block.getByTestId('calc-lgota').filter({ hasText: ACT });
  await expect(line).toContainText('faqat sinov uchun');
  await fits(page);

  // The offer waits for unsaved figures, like the ✅ beside it.
  await page.getByTestId('calc-basis').first().selectOption('unit');
  await page.getByTestId('calc-baza').first().fill('10');
  await expect(line.getByTestId('calc-lgota-apply')).toHaveCount(0);
  await page.getByTestId('calc-save-table').click();
  await expect(page.getByTestId('calc-unsaved')).toHaveCount(0, { timeout: 15_000 });

  const customs = page.getByTestId('calc-group-customs').first();
  const before = await customs.innerText();
  // Value $1000 with no duty: 12 % VAT alone.
  expect(before).not.toContain('120');
  await line.getByTestId('calc-lgota-apply').click();
  await expect(line.getByTestId('calc-lgota-in')).toBeVisible({ timeout: 15_000 });
  await expect(customs).toContainText('120');
});

test('a phone-wide screen holds the same line', async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(requestUrl);
  await expect(page.getByTestId('calc-lgota').filter({ hasText: ACT }).locator('visible=true')).toHaveCount(1);
  await fits(page);
  await page.goto(`/hisoblash/lugatlar?kod=${CODE}`);
  await expect(page.getByTestId('lgota-row').filter({ hasText: ACT })).toBeVisible();
  await fits(page);
});

test('its act is switched off and its job answered (cleanup as a test)', async ({ page }) => {
  await login(page);
  await page.goto(`/hisoblash/lugatlar?kod=${CODE}`);
  const row = page.getByTestId('lgota-row').filter({ hasText: ACT });
  await row.getByTestId('lgota-toggle').click();
  await page.goto(requestUrl);
  await expect(page.getByTestId('calc-lgota').filter({ hasText: ACT })).toHaveCount(0, { timeout: 15_000 });

  const take = page.getByTestId('calc-take');
  if (await take.isVisible()) {
    await take.click();
    await expect(take).toHaveCount(0, { timeout: 15_000 });
  }
  // Its price goes first: a job that can be sealed refuses «Готово», and a
  // seal would teach this product to every later spec.
  await page.getByTestId('calc-baza').first().fill('');
  await page.getByTestId('calc-save-table').click();
  await expect(page.getByTestId('calc-unsaved')).toHaveCount(0, { timeout: 15_000 });
  await page.getByTestId('calc-finish-open').click();
  await page.getByTestId('calc-answer-amount').fill('120');
  await page.getByTestId('calc-answer-note').fill('e2e');
  await page.getByTestId('calc-answer-internal').fill('e2e tozalash');
  await page.getByTestId('calc-finish').click();
  await expect(page.getByTestId('calc-answer')).toBeVisible({ timeout: 15_000 });

  await page.goto('/crm?scope=all');
  const card = page
    .getByTestId('funnel-desktop')
    .getByTestId('lead-card')
    .filter({ hasText: leadName })
    .first();
  await card.getByTestId('card-select').click();
  const bar = page.getByTestId('bulk-bar');
  const lost = await bar
    .getByTestId('bulk-stage')
    .locator('option[data-kind="lost"]')
    .first()
    .getAttribute('value');
  await bar.getByTestId('bulk-stage').selectOption(lost!);
  await bar.getByTestId('bulk-reason').fill('e2e tozalash');
  await bar.getByTestId('bulk-move').click();
  await expect(bar.getByTestId('bulk-result')).toContainText('1', { timeout: 15_000 });
});
