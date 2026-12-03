import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';

test('receptionist opens and replies to a business support ticket', async ({ page }, info) => {
  await signIn(page, PERSONA.receptionist, { next: '/app/elmwood-dental/support' });
  await expect(page.getByRole('heading', { name: 'Help & support', exact: true })).toBeVisible();
  const subject = 'Synthetic support issue ' + info.project.name + ' ' + Date.now();
  await page.getByLabel('Subject', { exact: true }).fill(subject);
  await page.getByLabel('Describe the issue').fill('Local browser test only');
  await page.getByRole('button', { name: 'Submit ticket' }).click();
  await page.getByRole('link', { name: subject, exact: true }).click();
  await expect(page.getByText('Local browser test only', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add private internal note' })).toHaveCount(0);
  await page.getByLabel('Message', { exact: true }).fill('Additional synthetic detail');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByText('Additional synthetic detail', { exact: true })).toBeVisible();
});
