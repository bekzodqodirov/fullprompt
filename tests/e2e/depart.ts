import { expect, type Page } from '@playwright/test';

/**
 * «Jo'natish» on a truck to abroad whose goods have no TNVED code: since 0181 it names them and asks (the owner,
 * 2027-01-01). A spec about something else says «ha» and goes on. Not for a truck that is asked nothing.
 */
export async function departCodeless(page: Page): Promise<void> {
  await page.getByTestId('depart-batch').click();
  // The lot may have been given a code by an earlier run on the same database: then nothing is asked, and the truck goes.
  const asked = page.getByTestId('depart-docs-yes');
  await expect(asked.or(page.getByTestId('open-unloading')).first()).toBeVisible({ timeout: 15_000 });
  if (!(await asked.isVisible())) return;
  await asked.click();
  await page.getByTestId('depart-questions-next').click();
}
