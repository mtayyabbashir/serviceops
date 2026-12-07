import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { queryLocal } from './db';
import { PASSWORD, PERSONA, signIn } from './helpers';
import { totp } from './totp';

/**
 * FEAT-005 E2E-USER-01: the member directory shows email and last sign-in, and a Business Admin changes
 * a member's roles; the database records the new roles and an audit event. Each run seeds its own admin
 * and member, so enrolling the admin's authenticator never touches shared personas.
 */
const TEAM = '/app/elmwood-dental/staff';

/** Inserts a password user (local DB only) with a profile, a membership and one system role at Gulberg. */
async function seedMember(kind: string, label: string, role: 'receptionist' | 'business_admin') {
  const userId = randomUUID();
  const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
  const email = `e2e.${kind}.${label}.${stamp}@elmwood.test`;
  const last = `${label}${stamp}`;
  await queryLocal(
    `insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                             raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                             confirmation_token, recovery_token, email_change_token_new, email_change)
     values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2,
             extensions.crypt($3, extensions.gen_salt('bf')), now(),
             '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '')`,
    [userId, email, PASSWORD],
  );
  await queryLocal(`update public.profiles set first_name = $2, last_name = $3 where id = $1`, [
    userId,
    kind === 'admin' ? 'Roleadmin' : 'Rolechange',
    last,
  ]);
  const [m] = await queryLocal<{ id: string }>(
    `insert into public.memberships (tenant_id, user_id)
     select id, $1 from public.tenants where slug = 'elmwood-dental' returning id`,
    [userId],
  );
  await queryLocal(
    `insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
     select t.id, $1, r.id, case when $2 = 'business_admin' then null else b.id end from public.tenants t
       join public.branches b on b.tenant_id = t.id and b.name = 'Gulberg'
       join public.roles r on r.tenant_id is null and r.key = $2
      where t.slug = 'elmwood-dental'`,
    [m!.id, role],
  );
  const first = kind === 'admin' ? 'Roleadmin' : 'Rolechange';
  return { email, membershipId: m!.id, name: `${first} ${last}` };
}

/** Role changes need an aal2 session: enrol an authenticator in this session (the e2e owner has none). */
async function enrolAuthenticator(page: Page) {
  await page.goto('/app/elmwood-dental/profile');
  await page.getByRole('button', { name: 'Set up two-step verification' }).click();
  const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
  await page.getByLabel('Authentication code').fill(totp(secret));
  await page.getByRole('button', { name: 'Turn on two-step verification' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Two-step verification is on' })).toBeVisible();
}

test('a Business Admin changes a member’s roles from the member directory', async ({ page }, info) => {
  test.setTimeout(60_000);
  const label = info.project.name.replace(/[^a-z0-9]/gi, '');
  const admin = await seedMember('admin', label, 'business_admin');
  const member = await seedMember('member', label, 'receptionist');
  await signIn(page, admin.email);
  await expect(page).toHaveURL(/\/app\/elmwood-dental/);

  // Without two-step verification the database refuses, and the dialog says why.
  await page.goto(TEAM);
  const row = page.getByTestId('member-row').filter({ hasText: member.email });
  await expect(row).toContainText('Receptionist');
  await expect(row).toContainText('Never');
  await row.getByRole('button', { name: 'Change roles' }).click();
  let dialog = page.getByRole('dialog', { name: `Change roles: ${member.name}` });
  await dialog.getByRole('checkbox', { name: /Service Provider · Gulberg/ }).check();
  await dialog.getByRole('button', { name: 'Save roles' }).click();
  await expect(dialog.getByRole('alert')).toContainText('two-step verification');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await enrolAuthenticator(page);
  await page.goto(TEAM);
  await row.getByRole('button', { name: 'Change roles' }).click();
  dialog = page.getByRole('dialog', { name: `Change roles: ${member.name}` });
  await dialog.getByRole('checkbox', { name: /Receptionist · Gulberg/ }).uncheck();
  await dialog.getByRole('checkbox', { name: /Service Provider · Gulberg/ }).check();
  await dialog.getByRole('button', { name: 'Save roles' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`Roles updated for ${member.name}`)).toBeVisible();
  await expect(row).toContainText('Service Provider');

  const roles = await queryLocal<{ key: string }>(
    `select r.key from public.membership_roles mr join public.roles r on r.id = mr.role_id where mr.membership_id = $1`,
    [member.membershipId],
  );
  expect(roles.map((r) => r.key)).toEqual(['service_provider']);
  const audit = await queryLocal<{ action: string }>(
    `select action from public.audit_events where resource_id = $1 order by occurred_at`,
    [member.membershipId],
  );
  expect(audit.map((a) => a.action)).toEqual(['access.member_roles.changed']);
});

test('the team page fits the mobile viewport (no page-level horizontal overflow)', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'mobile only');
  await signIn(page, PERSONA.owner);
  await expect(page).toHaveURL(/\/app\/elmwood-dental/);
  await page.goto(TEAM);
  await expect(page.getByTestId('member-row').first()).toBeVisible();
  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    viewport: innerWidth,
  }));
  expect(widths.page).toBeLessThanOrEqual(widths.viewport);
  expect(widths.viewport).toBeLessThan(500);
});

test('a branch manager sees no status controls and only branch roles', async ({ page }) => {
  await signIn(page, PERSONA.manager);
  await expect(page).toHaveURL(/\/app\/elmwood-dental/);
  await page.goto(TEAM);
  await expect(page.getByTestId('member-row').first()).toBeVisible();
  await expect(page.getByLabel('Membership action')).toHaveCount(0);
  await expect(page.getByTestId('member-row').filter({ hasText: PERSONA.owner })).toHaveCount(0);
});

test('nobody sees a role control on their own row', async ({ page }) => {
  await signIn(page, PERSONA.owner);
  await expect(page).toHaveURL(/\/app\/elmwood-dental/);
  await page.goto(TEAM);
  const own = page.getByTestId('member-row').filter({ hasText: PERSONA.owner });
  await expect(own).toContainText('You');
  await expect(own.getByRole('button', { name: 'Change roles' })).toHaveCount(0);
});
