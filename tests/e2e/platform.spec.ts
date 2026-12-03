import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { queryLocal } from './db';
import { PERSONA, openWorkspace, signIn } from './helpers';
import { totp } from './totp';

const admin = (project: string) => `platform.${project}@serviceops.test`;

/** Signs in a platform test admin (no authenticator at the start of each run) and enrols one. */
async function enrolPlatformAdmin(page: Page, email: string) {
  if (!/^platform\.(desktop|mobile)@serviceops\.test$/.test(email)) throw new Error('test admins only');
  await queryLocal(
    'delete from auth.mfa_factors where user_id = (select id from auth.users where email = $1)',
    [email],
  );
  await signIn(page, email);
  // AC-008-03: without an authenticator the console only offers the set-up page.
  await expect(page).toHaveURL(/\/platform\/security$/);
  await page.goto('/platform/tenants');
  await expect(page).toHaveURL(/\/platform\/security$/);
  await page.getByRole('button', { name: 'Set up two-step verification' }).click();
  const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
  await page.getByLabel('Authentication code').fill(totp(secret));
  await page.getByRole('button', { name: 'Turn on two-step verification' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Two-step verification is on' })).toBeVisible();
  return secret;
}

test.describe('FEAT-008a platform console', () => {
  test('AC-008-03/04: set-up gate, then overview and business directory', async ({ page }, info) => {
    await enrolPlatformAdmin(page, admin(info.project.name));
    // D8-7: the only authenticator of a platform admin can't be removed.
    await page.reload();
    await expect(page.getByText('Required for platform access')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove' })).toHaveCount(0);
    await page.goto('/platform');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Platform overview');
    await expect(page.locator('.workspace-name')).toHaveText('ServiceOps Platform');

    await page.goto('/platform/tenants');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Business directory');
    const directory = page.getByRole('region', { name: 'Business directory' });
    const elmwood = directory.getByRole('row', { name: /Elmwood Dental Studio/ });
    await expect(elmwood).toContainText('owner@elmwood.test');
    await expect(elmwood).toContainText('Growth');
    await page.getByLabel('Search businesses').fill('physio');
    await expect(directory.getByRole('row')).toHaveCount(2); // header + Momentum
    await expect(directory).toContainText('Momentum Physio');

    // The integrated support module replaces the former placeholder.
    await page.goto('/platform/support');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Support desk');
    await expect(page.getByRole('heading', { name: 'Ticket queue' })).toBeVisible();
  });

  test.afterEach(async ({}, info) => {
    if (info.title.startsWith('AC-008-05/06')) {
      // Isolate the local shared fixture even when a suspension assertion fails.
      await queryLocal("update public.tenants set status = 'trial' where slug = 'momentum-physio'");
    }
  });

  test('AC-008-05/06: suspend with a reason blocks members, reactivating restores access', async ({
    page,
    browser,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'changes shared tenant state: one project only');
    await enrolPlatformAdmin(page, admin(info.project.name));
    await page.goto('/platform/tenants');
    const row = page
      .getByRole('region', { name: 'Business directory' })
      .getByRole('row', { name: /Momentum Physio/ });
    await row.getByRole('button', { name: 'Manage Momentum Physio & Rehab' }).click();
    const dialog = page.getByRole('dialog', { name: 'Manage Momentum Physio & Rehab' });
    await dialog.getByLabel('Account status').selectOption('suspended');
    await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await dialog.getByLabel(/Reason/).fill('Unpaid invoice (test)');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status')).toContainText('Momentum Physio & Rehab updated');
    await expect(row.locator('.badge')).toHaveText('suspended');

    const audit = await queryLocal<{ metadata: { reason: string; status: string } }>(
      "select metadata from public.audit_events where action = 'platform.tenant.updated' and tenant_id = (select id from public.tenants where slug = 'momentum-physio') order by id desc limit 1",
    );
    expect(audit[0]?.metadata).toMatchObject({ reason: 'Unpaid invoice (test)', status: 'suspended' });

    const ctx = await browser.newContext();
    const member = await ctx.newPage();
    await signIn(member, 'owner@momentum.test');
    await expect(member).toHaveURL(/\/billing$/);
    await expect(member.getByRole('heading', { name: 'Business account access' })).toBeVisible();
    await member.goto('/app/momentum-physio');
    await expect(member).toHaveURL(/\/billing\/momentum-physio$/);

    await row.getByRole('button', { name: 'Manage Momentum Physio & Rehab' }).click();
    await dialog.getByLabel('Account status').selectOption('active');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toBeHidden();
    await expect(row.locator('.badge')).toHaveText('active');
    await member.goto('/app');
    await expect(member).toHaveURL(/\/app\/momentum-physio$/);
    await ctx.close();
  });

  test('AC-008-07: business members get "not found" for the console', async ({ page }) => {
    await openWorkspace(page, PERSONA.owner);
    const response = await page.goto('/platform/tenants');
    expect(response?.status()).toBe(404);
    await expect(page.getByText('Page not found')).toBeVisible();
  });

  test('console pages have no detectable accessibility violations', async ({ page }, info) => {
    await enrolPlatformAdmin(page, admin(info.project.name));
    for (const path of ['/platform', '/platform/tenants']) {
      await page.goto(path);
      // TD-14: prototype muted-text contrast is known debt (same exclusion as the other suites).
      const results = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze();
      expect(results.violations, path).toEqual([]);
    }
  });
});

test.describe('FEAT-018 business onboarding', () => {
  test('platform admin creates a business and activates its first owner', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'Creates a shared test tenant: desktop project only');
    await enrolPlatformAdmin(page, admin(info.project.name));
    await page.goto('/platform/tenants');
    await page.getByRole('button', { name: 'New business' }).click();
    const dialog = page.getByRole('dialog', { name: 'Onboard a business' });
    const unique = Date.now().toString(36);
    const slug = `e2e-onboard-${unique}`;
    const email = `e2e.onboard.${unique}@serviceops.test`;
    await dialog.getByLabel('Business name').fill(`Test Onboarding ${unique}`);
    await dialog.getByLabel('Workspace URL identifier').fill(slug);
    await dialog.getByLabel('First name').fill('New');
    await dialog.getByLabel('Last name').fill('Owner');
    await dialog.getByLabel('Owner email').fill(email);
    await dialog.getByRole('button', { name: 'Create & invite owner' }).click();
    await expect(page.getByRole('dialog', { name: 'Business created' })).toBeVisible();
    const invite = await page.getByLabel('One-time owner invitation link').inputValue();
    expect(new URL(invite).pathname).toMatch(/^\/invite\/[A-Za-z0-9_-]{43}$/);

    const tenants = await queryLocal<{ slug: string; members: number }>(
      `select t.slug, (select count(*)::int from public.memberships m where m.tenant_id=t.id) as members
       from public.tenants t where t.slug=$1`,
      [slug],
    );
    expect(tenants).toEqual([{ slug, members: 0 }]);

    await page.context().clearCookies();
    await page.goto(new URL(invite).pathname);
    await page.getByTestId('invite-accept').click();
    await expect(page).toHaveURL(/\/onboarding\/password\?next=/);
    await page.getByLabel('Password', { exact: true }).fill('ServiceOps demo onboarding owner 2026');
    await page.getByLabel('Confirm password').fill('ServiceOps demo onboarding owner 2026');
    await page.getByRole('button', { name: 'Save and continue' }).click();
    await expect(page).toHaveURL(new RegExp(`/app/${slug}`));

    const ownerRoles = await queryLocal<{ key: string }>(
      `select r.key from public.memberships m
       join auth.users u on u.id=m.user_id
       join public.membership_roles mr on mr.membership_id=m.id
       join public.roles r on r.id=mr.role_id
       where u.email=$1 and m.tenant_id=(select id from public.tenants where slug=$2)`,
      [email, slug],
    );
    expect(ownerRoles).toEqual([{ key: 'business_admin' }]);
  });
});
