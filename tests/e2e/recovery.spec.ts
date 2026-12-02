import { expect, test } from '@playwright/test';
import { PERSONA, openWorkspace, signIn } from './helpers';
import { emailFingerprint } from '../../src/modules/identity/hash';
import { activeSessionCount, queryLocal } from './db';
import { clearMailbox, confirmPath, countEmails, sixDigitCode, waitForEmail } from './mailpit';

// Dedicated seed accounts per test and project: Supabase sends at most one recovery email per
// address per minute, and these accounts' passwords change during runs.
const recoveryEmail = (kind: 'link' | 'code', project: string) =>
  `recovery.${kind === 'code' ? 'code.' : ''}${project}@elmwood.test`;

test.describe('FEAT-003b password recovery', () => {
  test('forgot password answers the same for unknown and known emails', async ({ page }) => {
    for (const email of ['nobody-at-all@elmwood.test', PERSONA.auraOwner]) {
      await page.goto('/forgot-password');
      await page.getByLabel('Email address').fill(email);
      await page.getByRole('button', { name: 'Send reset email' }).click();
      await expect(page.locator('.info-box[role=status]')).toContainText(
        'If an account exists for that email',
      );
    }
    expect(await countEmails('nobody-at-all@elmwood.test')).toBe(0);
  });

  test('hourly request limit hides verification and shows retry countdown', async ({ page }, info) => {
    const email = `recovery-limit-${info.project.name}@elmwood.test`;
    // Seed only the synthetic address's local hourly counter. The application still enforces its real limit.
    await queryLocal(
      'select public.check_rate_limit($1, 3, 3600) from generate_series(1, 3)',
      [`recovery:email:${emailFingerprint(email)}`],
    );
    await page.goto('/forgot-password');
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Send reset email' }).click();
    await expect(page.getByRole('heading', { name: 'Reset request limit reached' })).toBeVisible();
    await expect(page.getByRole('status')).toContainText('No new email was requested');
    await expect(page.getByRole('timer')).toBeVisible();
    await expect(page.getByLabel('Email verification code')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Verify code' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Resend email' })).toHaveCount(0);
    expect(await countEmails(email)).toBe(0);
  });

  test('resend is disabled for one minute and the code field accepts six digits', async ({ page }, info) => {
    const email = `recovery-resend-${info.project.name}@elmwood.test`;
    await page.clock.install();
    await page.goto('/forgot-password');
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Send reset email' }).click();
    const code = page.getByLabel('Email verification code');
    await expect(code).toHaveAttribute('maxlength', '6');
    await expect(code).toHaveAttribute('required', '');
    const resend = page.getByRole('button', { name: 'Resend email' });
    await expect(resend).toBeDisabled();
    await expect(page.getByRole('timer')).toBeVisible();
    await page.clock.fastForward(61_000);
    await expect(resend).toBeEnabled();
    await expect(page.getByRole('timer')).toHaveCount(0);
    expect(await countEmails(email)).toBe(0);
  });

  test('link flow: GET is side-effect free, Continue verifies, policy enforced, link single-use, notice sent', async ({
    page,
    browser,
  }, info) => {
    const email = recoveryEmail('link', info.project.name);
    const newPassword = `New long password ${info.project.name} ${Date.now()}`;
    await clearMailbox(email);

    // A separate browser plays the email security scanner and later retries the used link.
    const other = await browser.newContext();
    const otherPage = await other.newPage();

    await page.goto('/forgot-password');
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Send reset email' }).click();
    const mail = await waitForEmail(email, /Reset your ServiceOps password/);
    const path = confirmPath(mail.HTML);

    // Scanner simulation: opening the link (GET) twice must not consume it.
    await otherPage.goto(path);
    await expect(otherPage.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/reset-password$/);
    // m5: the page shows which account the link opened.
    await expect(page.getByTestId('reset-account')).toHaveText(`${email[0]}•••@elmwood.test`);

    await page.getByLabel('New password', { exact: true }).fill('short');
    await page.getByLabel('Confirm new password').fill('short');
    await page.getByRole('button', { name: 'Save new password' }).click();
    await expect(page.locator('#reset-error')).toContainText('at least 10 characters');

    await page.getByLabel('New password', { exact: true }).fill(newPassword);
    await page.getByLabel('Confirm new password').fill(`${newPassword}x`);
    await page.getByRole('button', { name: 'Save new password' }).click();
    await expect(page.locator('#reset-error')).toContainText('don’t match');

    await page.getByLabel('New password', { exact: true }).fill(newPassword);
    await page.getByLabel('Confirm new password').fill(newPassword);
    await page.getByRole('button', { name: 'Save new password' }).click();
    await expect(page).toHaveURL(/\/app\/elmwood-dental$/);

    await waitForEmail(email, /password was changed/);

    // The used link no longer works.
    await otherPage.goto(path);
    await otherPage.getByRole('button', { name: 'Continue' }).click();
    await expect(otherPage).toHaveURL(/\/auth\/error\?recovery=1$/);
    await expect(otherPage.getByRole('link', { name: 'Request a new reset email' })).toBeVisible();

    // The new password signs in.
    const fresh = await browser.newContext();
    const freshPage = await fresh.newPage();
    await signIn(freshPage, email, { password: newPassword });
    await expect(freshPage).toHaveURL(/\/app\/elmwood-dental$/);
    await fresh.close();
    await other.close();
  });

  test('6-digit code fallback works, a wrong code is refused, and a reset ends other sessions', async ({
    page,
    browser,
  }, info) => {
    const email = recoveryEmail('code', info.project.name);
    await clearMailbox(email);
    await page.goto('/forgot-password');
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Send reset email' }).click();
    await expect(page.locator('.info-box[role=status]')).toBeVisible();
    const mail = await waitForEmail(email, /Reset your ServiceOps password/);
    await expect(page.getByLabel('Email verification code')).toHaveAttribute('required', '');
    await page.getByLabel('Email verification code').fill('000000');
    await page.getByRole('button', { name: 'Verify code' }).click();
    await expect(page.locator('#code-error')).toContainText('incorrect or has expired');
    await page.getByLabel('Email verification code').fill(sixDigitCode(mail.Text));
    await page.getByRole('button', { name: 'Verify code' }).click();
    await expect(page).toHaveURL(/\/reset-password$/);

    const first = `Code flow password one ${Date.now()}`;
    const second = `Code flow password two ${Date.now()}`;
    const setPassword = async (value: string) => {
      await page.goto('/reset-password');
      await page.getByLabel('New password', { exact: true }).fill(value);
      await page.getByLabel('Confirm new password').fill(value);
      await page.getByRole('button', { name: 'Save new password' }).click();
      await expect(page).toHaveURL(/\/app\/elmwood-dental$/);
    };
    await setPassword(first);

    // A second device signs in: two sessions exist.
    const other = await browser.newContext();
    await signIn(await other.newPage(), email, { password: first });
    await expect.poll(() => activeSessionCount(email)).toBe(2);

    // Resetting again (still within the recovery window) signs out every other session.
    await setPassword(second);
    await expect.poll(() => activeSessionCount(email)).toBe(1);
    await other.close();
  });

  test('the reset page refuses ordinary (non-recovery) sessions', async ({ page }) => {
    await openWorkspace(page, PERSONA.owner);
    await page.goto('/reset-password');
    await expect(page).toHaveURL(/\/forgot-password\?expired=1$/);
  });

  test('a malformed confirm link shows the invalid-link state', async ({ page }) => {
    await page.goto('/auth/confirm?token_hash=%3Cscript%3E&type=recovery');
    await expect(page.getByRole('heading', { name: 'Link not valid' })).toBeVisible();
    await page.goto('/auth/confirm?token_hash=abcdefabcdefabcdefabcdef&type=signup');
    await expect(page.getByRole('heading', { name: 'Link not valid' })).toBeVisible();
  });

  test('session cookies are httpOnly (not readable by page scripts)', async ({ page, context }) => {
    await openWorkspace(page, PERSONA.owner);
    const jsVisible = await page.evaluate(() => document.cookie);
    expect(jsVisible).not.toMatch(/sb-[^=]*-auth-token/);
    const authCookies = (await context.cookies()).filter((c) => /sb-.*-auth-token/.test(c.name));
    expect(authCookies.length).toBeGreaterThan(0);
    expect(authCookies.every((c) => c.httpOnly)).toBe(true);
  });
});
