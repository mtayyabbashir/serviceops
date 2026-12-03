import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { PASSWORD, PERSONA, openWorkspace, signIn } from './helpers';

test.describe('FEAT-003 authentication', () => {
  test('AC-003-01: signed-out visitors are sent to login, keeping their destination', async ({ page }) => {
    await page.goto('/app/elmwood-dental/customers');
    await expect(page).toHaveURL('/login?next=%2Fapp%2Felmwood-dental%2Fcustomers');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  test('AC-003-02: wrong password and unknown email get the same generic message', async ({ page }) => {
    await signIn(page, PERSONA.auraOwner, { password: 'definitely-wrong-1' }); // gitleaks:allow (fake test value)
    await expect(page.locator('#login-error')).toHaveText('Email or password is incorrect.');
    await signIn(page, 'nobody-here@elmwood.test', { password: 'definitely-wrong-1' }); // gitleaks:allow (fake test value)
    await expect(page.locator('#login-error')).toHaveText('Email or password is incorrect.');
  });

  test('AC-003-04: a safe next path is honoured after login', async ({ page }) => {
    await signIn(page, PERSONA.owner, { next: '/app/elmwood-dental/customers' });
    await expect(page).toHaveURL(/\/app\/elmwood-dental\/customers$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customers');
  });

  test('AC-003-04: unsafe next values are ignored', async ({ page }) => {
    await signIn(page, PERSONA.owner, { next: '//evil.example/app' });
    await expect(page).toHaveURL(/\/app\/elmwood-dental$/);
  });

  test('AC-003-05: the owner sees the real business, name, role and full menu', async ({ page }) => {
    await openWorkspace(page, PERSONA.owner);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Business overview');
    await expect(page.locator('.workspace-name')).toHaveText('Elmwood Dental Studio');
    await expect(page.locator('.nameblock strong')).toHaveText('Hassan Malik');
    await expect(page.locator('.nameblock .small')).toHaveText('Business Admin');
    for (const item of ['Team & users', 'Business settings', 'Activity & audit', 'Payments & invoices']) {
      await expect(
        page.locator('nav.nav-body').getByRole('link', { name: item, exact: true }),
      ).toBeAttached();
    }
  });

  test('AC-003-06: a receptionist sees only what their role allows; restricted sections show No access', async ({
    page,
  }) => {
    await openWorkspace(page, PERSONA.receptionist);
    await expect(page.getByRole('link', { name: 'Front desk', exact: true })).toBeAttached();
    for (const hidden of ['Team & users', 'Business settings', 'Activity & audit', 'Branches']) {
      await expect(page.getByRole('link', { name: hidden, exact: true })).toHaveCount(0);
    }
    await page.goto('/app/elmwood-dental/settings');
    await expect(page.getByRole('heading', { name: 'You don’t have access to this page' })).toBeVisible();
  });

  test('AC-003-07: another business’s workspace is not found', async ({ page }) => {
    await openWorkspace(page, PERSONA.owner);
    const res = await page.goto('/app/aura-skin');
    expect(res?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });

  test('AC-003-08: a suspended member lands on the account-unavailable page', async ({ page }) => {
    await signIn(page, PERSONA.suspended);
    await expect(page).toHaveURL(/\/account\/unavailable$/);
    await expect(page.getByRole('heading', { name: 'Access unavailable' })).toBeVisible();
    await page.goto('/app/elmwood-dental');
    await expect(page).toHaveURL(/\/account\/unavailable$/);
  });

  test('AC-003-09: a member of two businesses chooses one, and can switch', async ({ page }) => {
    await signIn(page, PERSONA.multi);
    await expect(page).toHaveURL(/\/select-organization$/);
    await expect(page.getByRole('link', { name: /Elmwood Dental Studio/ })).toBeVisible();
    await page.getByRole('link', { name: /Aura Skin & Wellness/ }).click();
    await expect(page.locator('.workspace-name')).toHaveText('Aura Skin & Wellness');
    await expect(page.locator('.nameblock .small')).toHaveText('Cashier');
    await page.getByRole('button', { name: 'Account menu for Zainab Raza' }).click();
    await expect(page.getByRole('menuitem', { name: 'Switch business' })).toBeVisible();
  });

  test('AC-003-10: signing out ends the session', async ({ page }) => {
    await openWorkspace(page, PERSONA.provider);
    await page.locator('button.role-trigger').click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL('/login?reason=signed_out');
    await expect(page.getByRole('status').filter({ hasText: 'You have been signed out.' })).toBeVisible();
    await page.goto('/app');
    await expect(page).toHaveURL(/\/login\?next=%2Fapp$/);
  });

  test('a signed-in user visiting /login is sent to their workspace', async ({ page }) => {
    await openWorkspace(page, PERSONA.booking);
    await page.goto('/login');
    await expect(page).toHaveURL(/\/app\/elmwood-dental$/);
  });

  test('AC-003-11: pages carry a nonce-based CSP', async ({ request }) => {
    const a = (await request.get('/login')).headers()['content-security-policy'] ?? '';
    const b = (await request.get('/login')).headers()['content-security-policy'] ?? '';
    expect(a).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(a).toContain("frame-ancestors 'none'");
    expect(a).toContain("object-src 'none'");
    expect(a).not.toContain("'unsafe-eval'");
    expect(a.match(/nonce-([^']+)/)?.[1]).not.toBe(b.match(/nonce-([^']+)/)?.[1]);
  });

  test('AC-003-12: the login page has no serious accessibility violations', async ({ page }) => {
    await page.goto('/login');
    const results = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze();
    expect(
      results.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')).map((v) => v.id),
    ).toEqual([]);
  });

  test('show/hide password toggles visibility', async ({ page }) => {
    await page.goto('/login');
    const pw = page.getByLabel('Password', { exact: true });
    await pw.fill(PASSWORD);
    await expect(pw).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Show' }).click();
    await expect(pw).toHaveAttribute('type', 'text');
  });

  test('visual: login page', async ({ page }) => {
    await page.goto('/login');
    await expect(page).toHaveScreenshot('login.png', { animations: 'disabled' });
  });
});

test.describe('FEAT-003 rate limiting', () => {
  test('AC-003-03: after 5 failed attempts for one email, the next attempt is refused (even for unknown emails)', async ({
    page,
  }, info) => {
    // A unique, non-existent email per project: proves the limit also covers unknown accounts and
    // keeps the counter independent of other tests.
    const email = `rate-limit-${info.project.name}-${Date.now()}@elmwood.test`;
    for (let i = 0; i < 5; i++) {
      await signIn(page, email, { password: `wrong-password-${i}` });
      await expect(page.locator('#login-error')).toHaveText('Email or password is incorrect.');
    }
    await signIn(page, email, { password: PASSWORD });
    await expect(page.locator('#login-error')).toHaveText(/Too many sign-in attempts/);
  });

  test('successful sign-ins do not count towards the email limit', async ({ page, context }) => {
    for (let i = 0; i < 6; i++) {
      await context.clearCookies();
      await signIn(page, PERSONA.booking);
      await expect(page).toHaveURL(/\/app\/elmwood-dental/);
    }
  });
});
