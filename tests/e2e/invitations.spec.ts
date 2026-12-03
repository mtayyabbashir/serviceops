import { createHash } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { queryLocal } from './db';
import { PASSWORD, PERSONA, signIn } from './helpers';
import { clearMailbox, waitForEmail } from './mailpit';

/**
 * FEAT-006 invitations end to end against the local stack: Team page → outbox → Mailpit → /invite/[token]
 * → account creation or sign-in → membership. Never sends real email (Mailpit catches everything).
 */
const TEAM = '/app/elmwood-dental/staff';
const SUBJECT = /invited to join Elmwood Dental Studio/;
const MANAGER = 'manager@elmwood.test';

const stamp = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
const newEmail = (label: string, project: string) =>
  `e2e.invitee.${label}.${project}.${stamp()}@elmwood.test`;

async function axe(page: Page, include?: string) {
  const builder = new AxeBuilder({ page }).disableRules(['color-contrast']);
  const results = await (include ? builder.include(include) : builder).analyze();
  expect(results.violations).toEqual([]);
}

async function openTeam(page: Page, email: string = PERSONA.owner) {
  await signIn(page, email);
  await expect(page).toHaveURL(/\/app\/elmwood-dental/);
  await page.goto(TEAM);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Team & permissions');
}

async function invite(
  page: Page,
  person: { email: string; first: string; last: string; role: string; branch?: string; message?: string },
) {
  await page.getByRole('button', { name: 'Invite employee' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite team member' });
  await dialog.getByLabel('First name').fill(person.first);
  await dialog.getByLabel('Last name').fill(person.last);
  await dialog.getByLabel('Email').fill(person.email);
  await dialog.getByLabel('Role').selectOption({ label: person.role });
  if (person.branch) await dialog.getByLabel('Branch').selectOption({ label: person.branch });
  if (person.message) await dialog.getByLabel('Personal message (optional)').fill(person.message);
  await submitInvitation(page);
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status')).toContainText(`Invitation sent to ${person.email}`);
}

async function submitInvitation(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Invite team member' });
  const submit = dialog.getByRole('button', { name: 'Send invitation' });
  if (test.info().project.use.hasTouch) {
    // Dismiss the on-screen keyboard before interacting with the footer.
    await dialog.getByRole('heading', { name: 'Invite team member' }).tap({ timeout: 5000 });
  }
  await activateDialogButton(page, submit);
}

async function activateDialogButton(page: Page, submit: Locator) {
  await expect(submit).toBeInViewport({ ratio: 1 });
  if (!test.info().project.use.hasTouch) {
    await submit.click();
    return;
  }
  await expect(submit).toBeEnabled();
  const layout = await submit.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    const x = Math.floor(rect.x + rect.width / 2);
    const y = Math.floor(rect.y + rect.height / 2);
    const hit = document.elementFromPoint(x, y);
    const viewport = window.visualViewport;
    return {
      button: rect.toJSON(),
      point: { x, y },
      hit: hit?.tagName,
      hitClass: hit?.getAttribute('class'),
      hitsButton: hit ? button.contains(hit) : false,
      activeElement: document.activeElement?.tagName,
      viewport: viewport && {
        width: viewport.width,
        height: viewport.height,
        offsetLeft: viewport.offsetLeft,
        offsetTop: viewport.offsetTop,
        scale: viewport.scale,
      },
      documentWidth: document.documentElement.scrollWidth,
      documentScrollX: window.scrollX,
      documentScrollY: window.scrollY,
    };
  });
  try {
    // Check the browser's hit target before using a real touch at its CSS viewport coordinates.
    expect(layout.hitsButton, 'the visible submit button must receive the touch').toBe(true);
    await page.touchscreen.tap(layout.point.x, layout.point.y);
  } catch (error) {
    await test.info().attach('invitation-layout', {
      body: JSON.stringify(layout),
      contentType: 'application/json',
    });
    throw error;
  }
}

/** The /invite/<token> path from the invitation email (the link points at this app's origin). */
async function invitationPath(email: string) {
  const message = await waitForEmail(email, SUBJECT);
  const href = /href="(https?:\/\/[^"]+\/invite\/[A-Za-z0-9_-]{43})"/.exec(message.HTML)?.[1];
  if (!href) throw new Error('invitation link not found in email');
  expect(message.Text).toContain(href);
  return new URL(href).pathname;
}

const tokenHash = (path: string) => createHash('sha256').update(path.split('/').pop()!, 'utf8').digest('hex');

test.describe('FEAT-006 invitations', () => {
  test('AC-006-01..05: a new person is invited, accepts, sets a password and lands in the workspace', async ({
    page,
  }, info) => {
    const email = newEmail('new', info.project.name);
    await openTeam(page);
    await axe(page);
    await invite(page, {
      email,
      first: 'Nadia',
      last: 'Hussain',
      role: 'Receptionist',
      branch: 'Gulberg',
      message: 'Welcome to the front desk!',
    });
    const row = page.getByTestId('invitation-row').filter({ hasText: email });
    await expect(row).toContainText('pending');
    await expect(row).toContainText('Receptionist');

    const path = await invitationPath(email);
    // Only the hash is stored, and the email variables (with the link) are gone once sent (D6-3, D7-3).
    const [stored] = await queryLocal<{ id: string; status: string; payloads: string }>(
      `select i.id, i.status, (select count(*) from private.email_payloads p join public.email_messages m
              on m.id = p.message_id where m.related_id = i.id)::text as payloads
         from public.invitations i where encode(i.token_hash, 'hex') = $1`,
      [tokenHash(path)],
    );
    expect(stored?.status).toBe('pending');
    await expect
      .poll(
        async () =>
          (
            await queryLocal<{ n: string }>(
              `select count(*)::text as n from private.email_payloads p join public.email_messages m on m.id = p.message_id
          where m.related_id = $1`,
              [stored!.id],
            )
          )[0]!.n,
      )
      .toBe('0');
    await page.reload();
    await expect(page.getByTestId('invitation-row').filter({ hasText: email })).toContainText('Sent');

    // The invitee opens the link in a browser without the admin's session.
    await page.context().clearCookies();
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join Elmwood Dental Studio');
    await expect(page.getByTestId('invite-role')).toHaveText('Receptionist · Gulberg');
    await expect(page.getByTestId('invite-email')).toHaveText(/^e•••@elmwood\.test$/);
    await axe(page);
    // Opening the link (GET) changes nothing: scanner-safe.
    expect(await queryLocal('select 1 from auth.users where email = $1', [email])).toHaveLength(0);

    await page.getByTestId('invite-accept').click();
    await expect(page).toHaveURL(/\/onboarding\/password\?next=/);
    await expect(page.getByLabel('First name')).toHaveValue('Nadia');
    await axe(page);
    await page.getByLabel('Password', { exact: true }).fill('short');
    await page.getByLabel('Confirm password').fill('short');
    await page.getByRole('button', { name: 'Save and continue' }).click();
    await expect(page.locator('#onboarding-error')).toContainText('at least 10 characters');
    await page.getByLabel('Password', { exact: true }).fill('Front desk at Gulberg 2026');
    await page.getByLabel('Confirm password').fill('Front desk at Gulberg 2026');
    await page.getByRole('button', { name: 'Save and continue' }).click();
    await expect(page).toHaveURL(/\/app\/elmwood-dental$/);

    const membership = await queryLocal<{ status: string; role: string; branch: string }>(
      `select m.status, r.key as role, b.name as branch from public.memberships m
         join auth.users u on u.id = m.user_id
         join public.membership_roles mr on mr.membership_id = m.id
         join public.roles r on r.id = mr.role_id join public.branches b on b.id = mr.branch_id
        where u.email = $1`,
      [email],
    );
    expect(membership).toEqual([{ status: 'active', role: 'receptionist', branch: 'Gulberg' }]);

    // The link is single-use.
    await page.goto(path);
    await expect(page.getByTestId('invite-state')).toHaveAttribute('data-state', 'accepted');

    // The chosen password works for a normal sign-in.
    await page.context().clearCookies();
    await signIn(page, email, { password: 'Front desk at Gulberg 2026' });
    await expect(page).toHaveURL(/\/app\/elmwood-dental/);
  });

  test('AC-006-06: an existing account signs in as the invited email, then accepts', async ({
    page,
  }, info) => {
    const email = `invitee.existing.${info.project.name}@aura.test`;
    // The address is reused across runs: drop earlier (now invalid) invitation emails first.
    await clearMailbox(email);
    await openTeam(page);
    await invite(page, { email, first: 'Kiran', last: 'Abbas', role: 'Receptionist', branch: 'DHA Phase 5' });
    const path = await invitationPath(email);

    await page.context().clearCookies();
    await page.goto(path);
    await expect(page.getByTestId('invite-sign-in')).toBeVisible();
    await page.getByTestId('invite-sign-in').click();
    await expect(page).toHaveURL(/\/login\?next=/);
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByText('Accepting adds this business to your account')).toBeVisible();
    await page.getByTestId('invite-accept').click();
    await expect(page).toHaveURL(/\/app\/elmwood-dental$/);

    const rows = await queryLocal<{ slug: string; status: string }>(
      `select t.slug::text, m.status from public.memberships m join public.tenants t on t.id = m.tenant_id
         join auth.users u on u.id = m.user_id where u.email = $1 order by t.slug`,
      [email],
    );
    expect(rows).toEqual([
      { slug: 'aura-skin', status: 'active' },
      { slug: 'elmwood-dental', status: 'active' },
    ]);
  });

  test('AC-006-07/08: revoked, expired, mismatched and invalid links are refused', async ({ page }, info) => {
    const revoked = newEmail('revoked', info.project.name);
    const expired = newEmail('expired', info.project.name);
    const other = newEmail('other', info.project.name);
    await openTeam(page);
    await invite(page, { email: revoked, first: 'Revo', last: 'Ked', role: 'Cashier', branch: 'Gulberg' });
    await invite(page, { email: expired, first: 'Ex', last: 'Pired', role: 'Cashier', branch: 'Gulberg' });
    await invite(page, { email: other, first: 'Oth', last: 'Er', role: 'Cashier', branch: 'Gulberg' });
    const [revokedPath, expiredPath, otherPath] = await Promise.all([
      invitationPath(revoked),
      invitationPath(expired),
      invitationPath(other),
    ]);

    await page.getByRole('button', { name: `Revoke invitation to ${revoked}` }).click();
    await activateDialogButton(
      page,
      page
        .getByRole('dialog', { name: 'Revoke invitation?' })
        .getByRole('button', { name: 'Revoke invitation' }),
    );
    await expect(page.getByRole('status')).toContainText(`Invitation for ${revoked} revoked`);
    await queryLocal(
      "update public.invitations set expires_at = now() - interval '1 minute' where email = $1",
      [expired],
    );

    // Signed in as someone else (the owner): the invitation is refused, with a way to switch accounts.
    await page.goto(otherPath);
    await expect(page.getByTestId('invite-mismatch')).toContainText('e•••@elmwood.test');
    await expect(page.getByTestId('invite-accept')).toHaveCount(0);

    await page.context().clearCookies();
    await page.goto(revokedPath);
    await expect(page.getByTestId('invite-state')).toHaveAttribute('data-state', 'revoked');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Invitation withdrawn');
    await axe(page);
    await page.goto(expiredPath);
    await expect(page.getByTestId('invite-state')).toHaveAttribute('data-state', 'expired');
    await page.goto('/invite/not-a-real-token');
    await expect(page.getByTestId('invite-state')).toHaveAttribute('data-state', 'invalid');
    // Same answer for a well-formed but unknown token (no detail about whether anything exists).
    await page.goto(`/invite/${'A'.repeat(43)}`);
    await expect(page.getByTestId('invite-state')).toHaveAttribute('data-state', 'invalid');
  });

  test('AC-006-09: a Branch Manager is offered only delegable roles and their branch; escalation is refused by the server', async ({
    page,
  }) => {
    await openTeam(page, MANAGER);
    await page.getByRole('button', { name: 'Invite employee' }).click();
    const dialog = page.getByRole('dialog', { name: 'Invite team member' });
    await axe(page, '[role="dialog"]');
    const roleOptions = await dialog.getByLabel('Role').locator('option').allTextContents();
    expect(roleOptions).toContain('Receptionist');
    expect(roleOptions).not.toContain('Business Admin');
    await dialog.getByLabel('Role').selectOption({ label: 'Receptionist' });
    // Their only branch is preselected and the only choice.
    expect(await dialog.getByLabel('Branch').locator('option').allTextContents()).toEqual([
      'Choose a branch…',
      'Gulberg',
    ]);
    await expect(dialog.getByLabel('Branch')).toHaveValue(/[0-9a-f-]{36}/);

    // Tampering with the form (a role the UI didn't offer) is refused by the database and audited.
    const [admin] = await queryLocal<{ id: string }>(
      "select id from public.roles where tenant_id is null and key = 'business_admin'",
    );
    await dialog
      .getByLabel('Role')
      .evaluate((select, id) => select.appendChild(new Option('Injected admin role', id)), admin!.id);
    await dialog.getByLabel('Role').selectOption(admin!.id);
    const email = newEmail('escalation', test.info().project.name);
    await dialog.getByLabel('First name').fill('Esca');
    await dialog.getByLabel('Last name').fill('Lation');
    await dialog.getByLabel('Email').fill(email);
    await submitInvitation(page);
    await expect(dialog.getByTestId('invite-form-error')).toContainText(
      'You can only invite people with a role whose permissions you hold yourself',
    );
    expect(await queryLocal('select 1 from public.invitations where email = $1', [email])).toHaveLength(0);
    const audit = await queryLocal<{ reason: string }>(
      `select metadata->>'reason' as reason from public.audit_events
        where action = 'invitation.create_denied' and actor_user_id = (select id from auth.users where email = $1)
        order by id desc limit 1`,
      [MANAGER],
    );
    expect(audit[0]?.reason).toBe('role_not_delegable');
  });

  test('people without user.view or user.invite do not see invitations', async ({ page }) => {
    await signIn(page, PERSONA.receptionist);
    await expect(page).toHaveURL(/\/app\/elmwood-dental/);
    await page.goto(TEAM);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No access');
    await expect(page.getByRole('button', { name: 'Invite employee' })).toHaveCount(0);
  });
});
