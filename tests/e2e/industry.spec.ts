import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';
test('industry configuration and checklists are available to an administrator', async ({ page }) => {
  await signIn(page, PERSONA.owner, { next: '/app/elmwood-dental/verticals' });
  await expect(page.getByRole('heading', { name: 'Industry extensions', exact: true })).toBeVisible();
  await expect(page.getByLabel('Industry pack', { exact: true }).getByRole('option')).toHaveCount(8);
  await page.locator('.page-head').getByRole('link', { name: 'Appointment checklists', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Appointment checklists', exact: true })).toBeVisible();
});
