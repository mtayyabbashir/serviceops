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
  await page.goto(portal);
  await expect(page.getByRole('heading', { name: 'Customer sign in' })).toBeVisible();
  await page.getByRole('link', { name: 'Create an account' }).click();
  const request = page
    .locator('form')
    .filter({ has: page.getByRole('button', { name: 'Send verification code' }) });
  await request.getByLabel('Email').fill(email);
  await request.getByRole('button', { name: 'Send verification code' }).click();
  const verification = await waitForEmail(email, /Verify your ServiceOps customer account/);
  const confirm = page
    .locator('form')
    .filter({ has: page.getByRole('button', { name: 'Verify and register' }) });
  await confirm.getByLabel('Email').fill(email);
  await confirm.getByLabel('Verification code').fill(sixDigitCode(verification.Text));
  await confirm.getByLabel('Password (12 characters minimum)').fill(password);
  await confirm.getByRole('button', { name: 'Verify and register' }).click();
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
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'My appointments' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  const recovery = page
    .locator('form')
    .filter({ has: page.getByRole('button', { name: 'Send recovery code' }) });
  await recovery.getByLabel('Email').fill(email);
  await recovery.getByRole('button', { name: 'Send recovery code' }).click();
  const recoveryMail = await waitForEmail(email, /Customer password recovery/);
  const reset = page
    .locator('form')
    .filter({ has: page.getByRole('button', { name: 'Reset password', exact: true }) });
  await reset.getByLabel('Email').fill(email);
  await reset.getByLabel('Recovery code').fill(sixDigitCode(recoveryMail.Text));
  await reset.getByLabel('New password').fill(nextPassword);
  await reset.getByRole('button', { name: 'Reset password', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Customer sign in' })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(nextPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'My appointments' })).toBeVisible();
});
