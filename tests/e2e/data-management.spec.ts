import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';
test('business owner can inspect the customer import workspace', async ({ page }) => {
  await signIn(page, PERSONA.owner, { next: '/app/elmwood-dental/data-management' });
  await expect(page.getByRole('heading', { name: 'Data management', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bulk customer import' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download template' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Retention review' })).toBeVisible();
});
