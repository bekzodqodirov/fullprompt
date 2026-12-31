import type { Page } from '@playwright/test';

/**
 * «Jo'natish» on a truck to abroad whose goods have no TNVED code: since 0181 it names them and asks (the owner,
 * 2027-01-01). A spec about something else says «ha» and goes on. Not for a truck that is asked nothing.
 */
export async function departCodeless(page: Page): Promise<void> {
  await page.getByTestId('depart-batch').click();
  await page.getByTestId('depart-docs-yes').click();
  await page.getByTestId('depart-questions-next').click();
}
