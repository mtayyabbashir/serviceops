import { expect, test, type BrowserContext } from '@playwright/test';
import { queryLocal, resetTestAccount } from './db';
import { PERSONA, openWorkspace, signIn } from './helpers';
import { clearMailbox, confirmPath, waitForEmail } from './mailpit';
import { totp } from './totp';

/** Enrols a TOTP factor for `email` and returns its secret. */
async function enrolAuthenticator(context: BrowserContext, email: string) {
  const page = await context.newPage();
  await openWorkspace(page, email);
  await page.goto('/app/elmwood-dental/profile');
  await page.getByRole('button', { name: 'Set up two-step verification' }).click();
  const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
  await page.getByLabel('Authentication code').fill(totp(secret));
  await page.getByRole('button', { name: 'Turn on two-step verification' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Two-step verification is on' })).toBeVisible();
  await page.close();
  return secret;
}

test.describe('FEAT-003 review hardening (replays the independent review’s attacks)', () => {
  test('B1: editing the session cookie to hide the authenticator does not skip the second step', async ({
    browser,
  }, info) => {
    const email = `mfa.${info.project.name}@elmwood.test`;
    await enrolAuthenticator(await browser.newContext(), email);

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await signIn(page, email);
    await expect(page).toHaveURL(/\/login\/mfa/);

    // Tamper: decode the auth cookie(s), delete user.factors, write it back as one cookie.
    const cookies = (await ctx.cookies()).filter((c) => /^sb-.*-auth-token(\.\d+)?$/.test(c.name));
    const base = cookies[0]!.name.replace(/\.\d+$/, '');
    const joined = cookies
      .sort((a, b) => Number(a.name.split('.').pop()) - Number(b.name.split('.').pop()))
      .map((c) => c.value)
      .join('');
    const session = JSON.parse(Buffer.from(joined.replace(/^base64-/, ''), 'base64url').toString('utf8'));
    delete session.user.factors;
    const forged = `base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`;
    await ctx.clearCookies();
    await ctx.addCookies([{ ...cookies[0]!, name: base, value: forged }]);

    for (const path of [
      '/app/elmwood-dental',
      '/app/elmwood-dental/profile',
      '/app/elmwood-dental/customers',
    ]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/login\/mfa\?next=/);
    }
    await ctx.close();
  });

  test('B2: with admin MFA required, client-side navigation cannot escape the set-up page', async ({
    page,
    isMobile,
  }) => {
    await queryLocal(
      "update private.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required'",
    );
    try {
      await signIn(page, PERSONA.owner);
      await expect(page).toHaveURL('/app/elmwood-dental/profile?mfa=required&next=%2Fapp%2Felmwood-dental');
      await expect(
        page.getByRole('alert').filter({ hasText: 'two-step verification is required' }),
      ).toBeVisible();
      // Client-side navigation through the menu: Next.js does not re-run the layout, so the page's own
      // gate must hold (this is exactly how the review bypassed it).
      if (isMobile) await page.getByRole('button', { name: 'Open menu' }).click();
      await page.getByRole('link', { name: 'Customers', exact: true }).click();
      await expect(page).toHaveURL(
        '/app/elmwood-dental/profile?mfa=required&next=%2Fapp%2Felmwood-dental%2Fcustomers',
      );
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('My profile & security');
      // And a full page load of another section is gated too.
      await page.goto('/app/elmwood-dental/customers');
      await expect(page).toHaveURL(
        '/app/elmwood-dental/profile?mfa=required&next=%2Fapp%2Felmwood-dental%2Fcustomers',
      );
    } finally {
      await queryLocal(
        "update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required'",
      );
    }
  });

  test('M2: parallel wrong-password attempts cannot exceed the per-email limit', async ({
    browser,
  }, info) => {
    const email = `parallel-${info.project.name}-${Date.now()}@elmwood.test`;
    const pages = await Promise.all(
      Array.from({ length: 8 }, async () => (await browser.newContext()).newPage()),
    );
    await Promise.all(pages.map((p) => p.goto('/login')));
    for (const p of pages) {
      await p.getByLabel('Email address').fill(email);
      await p.getByLabel('Password', { exact: true }).fill('wrong-password-x');
    }
    await Promise.all(pages.map((p) => p.getByRole('button', { name: 'Sign in' }).click()));
    const messages = await Promise.all(
      pages.map(async (p) => (await p.locator('#login-error').textContent({ timeout: 15_000 })) ?? ''),
    );
    const reachedAuth = messages.filter((m) => m.includes('incorrect')).length;
    expect(reachedAuth).toBeLessThanOrEqual(5);
    expect(messages.filter((m) => m.includes('Too many')).length).toBeGreaterThanOrEqual(3);
  });

  test('M1: sign-in responses take the same minimum time for known and unknown emails', async ({ page }) => {
    const timeAttempt = async (email: string) => {
      await page.goto('/login');
      await page.getByLabel('Email address').fill(email);
      await page.getByLabel('Password', { exact: true }).fill('wrong-password-timing');
      const t0 = Date.now();
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.locator('#login-error')).toBeVisible();
      return Date.now() - t0;
    };
    expect(await timeAttempt('timing-unknown@elmwood.test')).toBeGreaterThanOrEqual(680);
    expect(await timeAttempt(PERSONA.auraOwner)).toBeGreaterThanOrEqual(680);
  });

  test('m2: a person with an authenticator can still recover their password (via the second step)', async ({
    browser,
  }, info) => {
    // Dedicated account, restored here (earlier tests in the run change its password): enrol, then recover.
    const email = `password.${info.project.name}@elmwood.test`;
    await resetTestAccount(email);
    const secret = await enrolAuthenticator(await browser.newContext(), email);
    await clearMailbox(email);
    const page = await (await browser.newContext()).newPage();
    await page.goto('/forgot-password');
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Send reset email' }).click();
    const mail = await waitForEmail(email, /Reset your ServiceOps password/);
    await page.goto(confirmPath(mail.HTML));
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/login\/mfa\?next=%2Freset-password$/);
    await page.getByLabel('Authentication code').fill(totp(secret));
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page).toHaveURL(/\/reset-password$/);
    const next = `Recovered with MFA ${Date.now()}`;
    await page.getByLabel('New password', { exact: true }).fill(next);
    await page.getByLabel('Confirm new password').fill(next);
    await page.getByRole('button', { name: 'Save new password' }).click();
    await expect(page).toHaveURL(/\/app\//);
  });
});
