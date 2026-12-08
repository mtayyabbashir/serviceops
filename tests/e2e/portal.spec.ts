import { expect, test } from '@playwright/test';
import { queryLocal } from './db';
import { clearMailbox, waitForEmail, sixDigitCode } from './mailpit';

const portal = '/portal/elmwood-dental';

test('customer can register, sign in and recover a password using local Mailpit', async ({ page }, info) => {
  // Only the isolated local stack is modified. The separate SQL test covers staff MFA authorization.
  await queryLocal(`insert into public.portal_settings (tenant_id, enabled)
      select id, true from public.tenants where slug = 'elmwood-dental'
      on conflict (tenant_id) do update set enabled = true`);
  const email = 'e2e.portal.' + info.project.name + '.' + Date.now() + '@elmwood.test';
  const password = 'Local portal test password 2026';
  const nextPassword = 'Local portal recovered password 2026';
  await clearMailbox(email);
  // Recovery for an address with no account looks exactly like the real thing (no enumeration).
  await page.goto(portal + '/forgot-password');
  await page.getByLabel('Email address').fill('nobody.' + Date.now() + '@elmwood.test');
  await page.getByRole('button', { name: 'Send recovery code' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'a 6-digit code is on its way' })).toBeVisible();
  await page.goto(portal);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Send verification code' }).click();
  // The confirmation step is unmistakable and carries the email over (no second email field).
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: email })).toBeVisible();
  const verification = await waitForEmail(email, /Verify your ServiceOps customer account/);
  await page.getByLabel('Verification code').fill(sixDigitCode(verification.Text));
  await page.getByLabel('Choose a password').fill(password);
  await page.getByRole('button', { name: 'Verify and create account' }).click();
  await expect(page.getByRole('heading', { name: 'Your details' })).toBeVisible();
  await page.getByLabel('Full name').fill('Portal test customer ' + info.project.name);
  const phone = '+923' + String(Date.now()).slice(-9);
  await page.getByLabel('Pakistan mobile number (+92)').fill(phone);
  await page.getByRole('button', { name: 'Register profile' }).click();
  await expect(page.getByRole('heading', { name: 'My appointments' })).toBeVisible();
  expect(
    await queryLocal(
      'select 1 from public.memberships m join auth.users u on u.id=m.user_id where u.email=$1',
      [email],
    ),
  ).toHaveLength(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'My appointments' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Send recovery code' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const recoveryMail = await waitForEmail(email, /Customer password recovery/);
  await page.getByLabel('Recovery code').fill(sixDigitCode(recoveryMail.Text));
  await page.getByLabel('New password').fill(nextPassword);
  await page.getByRole('button', { name: 'Reset password', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(nextPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'My appointments' })).toBeVisible();
});
