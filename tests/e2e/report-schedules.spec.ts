import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';

test('report schedule and chart controls are available to authorized owners', async ({ page }) => {
  await signIn(page, PERSONA.owner, { next: '/app/elmwood-dental/analytics' });
  await expect(page.getByRole('heading', { name: 'Reports & analytics' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Visual analytics' })).toBeVisible();
  await page.getByRole('link', { name: 'Scheduled reports' }).click();
  await expect(page.getByRole('heading', { name: 'Scheduled reports' })).toBeVisible();
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Create schedule' }) });
  await form.getByLabel('Frequency').selectOption('weekly');
  await form.getByLabel('Weekday').selectOption('3');
  await form.getByLabel('Delivery time').fill('10:15');
  await form.getByLabel('Timezone (IANA)').fill('Asia/Karachi');
  await form.getByRole('button', { name: 'Create schedule' }).click();
  await expect(page.getByText('Schedule saved.', { exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '10:15 · Asia/Karachi' }).first()).toBeVisible();
});
