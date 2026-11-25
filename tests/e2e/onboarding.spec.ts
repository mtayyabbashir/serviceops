import { createHash } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { queryLocal } from './db';
import { signIn } from './helpers';
import { clearMailbox, waitForEmail } from './mailpit';
import { totp } from './totp';

/**
 * FEAT-008b "Onboard new business": platform admin → wizard → provision_tenant → owner invitation in
 * Mailpit → owner accepts, sets a password and lands as Business Admin. Local stack only; no real email.
 */
const admin = (project: string) => `platform.${project}@serviceops.test`;
const stamp = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

async function axe(page: Page, include?: string) {
  const builder = new AxeBuilder({ page }).disableRules(['color-contrast']);
  const results = await (include ? builder.include(include) : builder).analyze();
  expect(results.violations).toEqual([]);
}

/** Signs in a platform test admin (factors removed by the global setup / here) and enrols an authenticator. */
async function enrolPlatformAdmin(page: Page, email: string) {
  if (!/^platform\.(desktop|mobile)@serviceops\.test$/.test(email)) throw new Error('test admins only');
  await queryLocal(
    'delete from auth.mfa_factors where user_id = (select id from auth.users where email = $1)',
    [email],
  );
  await signIn(page, email);
  await expect(page).toHaveURL(/\/platform\/security$/);
  await page.getByRole('button', { name: 'Set up two-step verification' }).click();
  const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
  await page.getByLabel('Authentication code').fill(totp(secret));
  await page.getByRole('button', { name: 'Turn on two-step verification' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Two-step verification is on' })).toBeVisible();
}

async function invitationPath(email: string, business: string) {
  const message = await waitForEmail(email, new RegExp(`invited to join ${business}`));
  const href = /href="(https?:\/\/[^"]+\/invite\/[A-Za-z0-9_-]{43})"/.exec(message.HTML)?.[1];
  if (!href) throw new Error('invitation link not found in email');
  expect(message.Text).toContain('The ServiceOps team invited you');
  return new URL(href).pathname;
}

test.describe('FEAT-008b onboard new business', () => {
  test('AC-008b-01..06: platform admin onboards a business; the owner accepts and lands as Business Admin', async ({
    page,
  }, info) => {
    const id = stamp();
    const business = `E2E Onboard ${id}`;
    const ownerEmail = `e2e.owner.${info.project.name}.${id}@onboard.test`;
    await clearMailbox(ownerEmail);
    await enrolPlatformAdmin(page, admin(info.project.name));

    await page.goto('/platform/tenants');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Business directory');
    await axe(page);
    await page.getByRole('button', { name: 'Onboard new business' }).click();
    const dialog = page.getByRole('dialog', { name: 'Onboard a new business' });
    await expect(dialog.locator('.step-dot.active')).toHaveCount(1);
    await expect(dialog.getByText('STEP 1 OF 3 · ORGANIZATION IDENTITY')).toBeVisible();
    await axe(page, '[role="dialog"]');

    // Step 1: identity (validated before moving on).
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(dialog.getByText('The business name needs at least 2 characters.')).toBeVisible();
    await dialog.getByLabel('Registered business name').fill(business);
    await dialog.getByLabel('Industry').selectOption('Salon & Spa');
    await dialog.getByLabel('Primary owner name').fill('Hina Qureshi');
    await dialog.getByLabel('Owner email').fill(ownerEmail);
    await dialog.getByLabel('Contact phone').fill('+92 42 3577 0000');
    await dialog.getByRole('button', { name: 'Continue' }).click();

    // Step 2: branch, hours, plan.
    await expect(dialog.getByText('STEP 2 OF 3 · OPERATIONS SETUP')).toBeVisible();
    await expect(dialog.locator('.step-dot.active')).toHaveCount(2);
    await dialog.getByLabel('First branch name').fill('DHA Phase 5');
    await dialog.getByLabel('Branch address').fill('Plot 12, Commercial Area');
    await dialog.getByLabel('Subscription plan').selectOption('enterprise');
    await dialog.getByLabel('Closes at').fill('08:00');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(dialog.getByText('Closing time must be after opening time.')).toBeVisible();
    await dialog.getByLabel('Closes at').fill('21:00');
    await dialog.getByRole('button', { name: 'Continue' }).click();

    // Step 3: starter service and resource (prototype defaults), then create.
    await expect(dialog.getByText('STEP 3 OF 3 · STARTER SERVICE')).toBeVisible();
    await dialog.getByLabel('First bookable service').fill('Signature haircut');
    await dialog.getByLabel('Requires resource').selectOption('Chair');
    await expect(dialog.locator('.info-box')).toContainText(ownerEmail);
    await axe(page, '[role="dialog"]');
    await dialog.getByRole('button', { name: 'Create business workspace' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status')).toContainText(
      `${business} onboarded. Invitation sent to ${ownerEmail}`,
    );

    // Directory: the owner is invited, not yet a member.
    const row = page
      .getByRole('region', { name: 'Business directory' })
      .getByRole('row', { name: new RegExp(business) });
    await expect(row).toContainText(ownerEmail);
    await expect(row.locator('.badge').first()).toHaveText('owner invited');
    const [tenant] = await queryLocal<{
      id: string;
      slug: string;
      status: string;
      plan: string;
      branches: string;
      services: string;
      resources: string;
      admin_members: string;
    }>(
      `select t.id, t.slug::text, t.status, t.plan,
              (select count(*) from public.branches b where b.tenant_id = t.id)::text as branches,
              (select count(*) from public.services s where s.tenant_id = t.id and s.name = 'Signature haircut')::text as services,
              (select count(*) from public.resources r where r.tenant_id = t.id and r.name = 'Chair 01')::text as resources,
              (select count(*) from public.memberships m join auth.users u on u.id = m.user_id
                where m.tenant_id = t.id and u.email = $2)::text as admin_members
         from public.tenants t where t.name = $1`,
      [business, admin(info.project.name)],
    );
    expect(tenant).toMatchObject({
      status: 'trial',
      plan: 'enterprise',
      branches: '1',
      services: '1',
      resources: '1',
      admin_members: '0',
    });

    // Resend: too soon at first; after 10 minutes it rotates the link (old link dead).
    const firstPath = await invitationPath(ownerEmail, business);
    await row.getByRole('button', { name: `Resend owner invitation for ${business}` }).click();
    await expect(page.getByRole('status')).toContainText('less than 10 minutes ago');
    await queryLocal(
      "update public.invitations set last_sent_at = now() - interval '11 minutes' where tenant_id = $1",
      [tenant!.id],
    );
    await clearMailbox(ownerEmail);
    await row.getByRole('button', { name: `Resend owner invitation for ${business}` }).click();
    await expect(page.getByRole('status')).toContainText(`Invitation sent again to ${ownerEmail}`);
    const path = await invitationPath(ownerEmail, business);
    expect(path).not.toBe(firstPath);
    const audit = await queryLocal<{ action: string }>(
      "select action from public.audit_events where tenant_id = $1 and action like 'platform.%' order by id",
      [tenant!.id],
    );
    expect(audit.map((a) => a.action)).toEqual([
      'platform.tenant.provisioned',
      'platform.owner_invitation.resent',
    ]);
    // Only the hash is stored.
    const hash = createHash('sha256').update(path.split('/').pop()!, 'utf8').digest('hex');
    expect(
      await queryLocal(
        'select 1 from public.invitations where encode(token_hash, $2) = $1 and tenant_id = $3',
        [hash, 'hex', tenant!.id],
      ),
    ).toHaveLength(1);

    // The owner opens the (new) link without the platform admin's session.
    await page.context().clearCookies();
    await page.goto(firstPath);
    await expect(page.getByTestId('invite-state')).toHaveAttribute('data-state', 'invalid');
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Join ${business}`);
    await expect(page.getByTestId('invite-role')).toHaveText('Business Admin');
    await axe(page);
    await page.getByTestId('invite-accept').click();
    await expect(page).toHaveURL(/\/onboarding\/password\?next=/);
    await expect(page.getByLabel('First name')).toHaveValue('Hina');
    await expect(page.getByLabel('Last name')).toHaveValue('Qureshi');
    await page.getByLabel('Password', { exact: true }).fill('Salon owner in DHA 2026');
    await page.getByLabel('Confirm password').fill('Salon owner in DHA 2026');
    await page.getByRole('button', { name: 'Save and continue' }).click();
    await expect(page).toHaveURL(new RegExp(`/app/${tenant!.slug}$`));
    if (info.project.name === 'desktop')
      await expect(page.locator('.role-trigger')).toContainText('Business Admin');

    const membership = await queryLocal<{ role: string; branch: string | null }>(
      `select r.key as role, mr.branch_id as branch from public.memberships m
         join auth.users u on u.id = m.user_id
         join public.membership_roles mr on mr.membership_id = m.id
         join public.roles r on r.id = mr.role_id
        where u.email = $1 and m.tenant_id = $2 and m.status = 'active'`,
      [ownerEmail, tenant!.id],
    );
    expect(membership).toEqual([{ role: 'business_admin', branch: null }]);
  });

  test('a duplicate business name is refused and the wizard returns to step 1', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'validation path: one project is enough');
    await enrolPlatformAdmin(page, admin(info.project.name));
    await page.goto('/platform/tenants');
    await page.getByRole('button', { name: 'Onboard new business' }).click();
    const dialog = page.getByRole('dialog', { name: 'Onboard a new business' });
    await dialog.getByLabel('Registered business name').fill('elmwood   DENTAL studio');
    await dialog.getByLabel('Primary owner name').fill('Test Owner');
    await dialog.getByLabel('Owner email').fill(`e2e.dup.${stamp()}@onboard.test`);
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await dialog.getByLabel('First bookable service').fill('');
    await dialog.getByRole('button', { name: 'Create business workspace' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('A business with this name already exists.');
    await expect(dialog.getByText('STEP 1 OF 3 · ORGANIZATION IDENTITY')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
  });
});
