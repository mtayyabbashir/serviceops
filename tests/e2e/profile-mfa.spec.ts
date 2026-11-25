import { expect, test } from '@playwright/test';
import { PASSWORD, openWorkspace, signIn } from './helpers';
import { totp } from './totp';

const account = (kind: 'mfa' | 'password', project: string) => `${kind}.${project}@elmwood.test`;

test.describe('FEAT-003c profile, password and two-step verification', () => {
  test('profile: edit own name and phone; invalid phone is refused', async ({ page }, info) => {
    await openWorkspace(page, account('password', info.project.name));
    await page.goto('/app/elmwood-dental/profile');
    await page.getByLabel('Mobile number').fill('not a phone');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'valid phone' })).toBeVisible();
    await page.getByLabel('First name').fill('Areeba Updated');
    await page.getByLabel('Mobile number').fill('0300-1234567');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.locator('.info-box[role=status]').filter({ hasText: 'Profile saved.' })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('First name')).toHaveValue('Areeba Updated');
    await expect(page.locator('.nameblock strong')).toContainText('Areeba Updated');
  });

  test('change password: wrong current password refused; success works and the new password signs in', async ({
    page,
    browser,
  }, info) => {
    const email = account('password', info.project.name);
    const next = `Changed password ${info.project.name} ${Date.now()}`;
    await openWorkspace(page, email);
    await page.goto('/app/elmwood-dental/profile');
    await page.getByLabel('Current password').fill('not-my-password-1');
    await page.getByLabel('New password', { exact: true }).fill(next);
    await page.getByLabel('Confirm new password').fill(next);
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.locator('#password-error')).toContainText('current password is incorrect');

    await page.getByLabel('Current password').fill(PASSWORD);
    await page.getByLabel('New password', { exact: true }).fill(next);
    await page.getByLabel('Confirm new password').fill(next);
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(
      page.locator('.info-box[role=status]').filter({ hasText: 'Password changed.' }),
    ).toBeVisible();

    const fresh = await (await browser.newContext()).newPage();
    await signIn(fresh, email, { password: PASSWORD });
    await expect(fresh.locator('#login-error')).toHaveText('Email or password is incorrect.');
    await signIn(fresh, email, { password: next });
    await expect(fresh).toHaveURL(/\/app\/elmwood-dental$/);
  });

  test('MFA: set up with an authenticator, then sign-in requires a code; wrong codes are refused; removal works', async ({
    page,
    browser,
  }, info) => {
    const email = account('mfa', info.project.name);
    await openWorkspace(page, email);
    await page.goto('/app/elmwood-dental/profile');
    await page.getByRole('button', { name: 'Set up two-step verification' }).click();
    const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
    await expect(page.getByAltText('QR code for your authenticator app')).toBeVisible();
    await page.getByLabel('Authentication code').fill('000000');
    await page.getByRole('button', { name: 'Turn on two-step verification' }).click();
    await expect(page.locator('#enroll-error')).toBeVisible();
    await page.getByLabel('Authentication code').fill(totp(secret));
    await page.getByRole('button', { name: 'Turn on two-step verification' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Two-step verification is on' })).toBeVisible();

    // A new sign-in now needs the second step, and the workspace is unreachable until it's passed.
    const ctx = await browser.newContext();
    const other = await ctx.newPage();
    await signIn(other, email);
    await expect(other).toHaveURL(/\/login\/mfa\?next=/);
    await other.goto('/app/elmwood-dental/customers');
    await expect(other).toHaveURL(/\/login\/mfa\?next=%2Fapp%2Felmwood-dental%2Fcustomers$/);
    await other.getByLabel('Authentication code').fill('123456');
    await other.getByRole('button', { name: 'Verify' }).click();
    await expect(other.locator('#mfa-error')).toContainText('incorrect');
    await other.getByLabel('Authentication code').fill(totp(secret));
    await other.getByRole('button', { name: 'Verify' }).click();
    await expect(other).toHaveURL(/\/app\/elmwood-dental\/customers$/);

    // Remove the authenticator from the verified (aal2) session.
    await other.goto('/app/elmwood-dental/profile');
    await other.getByRole('button', { name: 'Remove' }).click();
    await expect(other.getByRole('button', { name: 'Set up two-step verification' })).toBeVisible();
    await ctx.close();
  });
});
