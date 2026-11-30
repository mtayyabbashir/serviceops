import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';

test('owner enables the portal and customer authentication screens are reachable', async ({ page }) => {
  await signIn(page, PERSONA.owner, { next: '/app/elmwood-dental/portal' });
  await expect(page.getByRole('heading', { name: 'Customer portal settings' })).toBeVisible();
  await page.getByLabel('Enable customer self-service').check();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  await page.context().clearCookies();
  await page.goto('/portal/elmwood-dental');
  await expect(page.getByRole('heading', { name: 'Customer sign in' })).toBeVisible();
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page.getByRole('heading', { name: 'Create customer account' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send verification code' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Verify and register' })).toBeVisible();
  await page.getByRole('link', { name: 'Already registered? Sign in' }).click();
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('heading', { name: 'Reset customer password' })).toBeVisible();
});
